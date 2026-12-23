<a id="priority-and-the-nominated-node"></a>
# The preemptor does not get the node it emptied — it gets a claim on it

!!! abstract "At a glance"
    **You will learn:** when a high-priority pod triggers preemption, the scheduler sets `status.nominatedNodeName` on it and **ends the cycle without binding it**. The pod goes back through the queue and is scheduled on a later attempt, after the victims are gone. The nomination is a reservation against the scheduler's own future decisions, not a placement.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the queue state machine](19-three-queues-and-two-exits.md): the interesting half of this lab is which queue the preemptor sits in between the nomination and the bind.

    **Keep it running:** the low-priority `ballast` and both PriorityClasses. [Lab 26](26-selectvictimsonnode-and-a-pdb-that-forbids.md) uses them.

## Why this matters

This is the mechanism, with one victim, on two nodes. [Drill 5.C2](35-5c2-preemption-with-real-victims.md) is victim *selection* among many candidates, at scale.

## Setup

### 1. Create two PriorityClasses

```sh
kubectl apply -f - <<'EOF'
apiVersion: scheduling.k8s.io/v1
kind: PriorityClass
metadata: {name: academy-low}
value: 100
globalDefault: false
---
apiVersion: scheduling.k8s.io/v1
kind: PriorityClass
metadata: {name: academy-high}
value: 100000
globalDefault: false
EOF
```

:white_check_mark: **Expect:** `priorityclass.scheduling.k8s.io/academy-low created` and the same for `academy-high`.

### 2. Fill the worker with low-priority pods

[Lab 24](24-a-pod-that-is-never-considered.md) deleted `ballast`. Recreate it as in [lab 20](20-watch-a-pod-move.md), with `priorityClassName: academy-low`:

```sh
kubectl -n sched-lab apply -f - <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: {name: ballast}
spec:
  replicas: 3
  selector: {matchLabels: {app: ballast}}
  template:
    metadata: {labels: {app: ballast}}
    spec:
      priorityClassName: academy-low
      containers:
      - name: pause
        image: registry.k8s.io/pause:3.9
        resources: {requests: {cpu: 500m}}
EOF
kubectl -n sched-lab get pods -o wide
```

Adjust `replicas` until every `ballast` pod is `Running` and less than 500m of CPU requests is left on the worker.

:white_check_mark: **Expect:** all `ballast` pods `Running` on the worker. Write down which pods are where.

## Steps

### 1. Predict before you run

Read [KEP-268](../../strands/source-reading.md#area-3-scheduler) first. Answer its question in writing **before** the experiment: why a nominated node rather than an immediate bind?

:white_check_mark: **Expect:** two defensible reasons. One of them is about [the binding cycle you already measured](13-why-the-bind-is-async.md).

### 2. Watch three things at once

In three sessions:

```sh
kubectl -n sched-lab get pods -o wide -w
kubectl -n sched-lab get events -w --field-selector reason=Preempted
while :; do date +%T.%N; kubectl -n sched-lab get pod bully -o jsonpath='{.status.nominatedNodeName}{" "}{.spec.nodeName}{"\n"}' 2>/dev/null; sleep 0.3; done
```

:white_check_mark: **Expect:** the pod list, an empty event watch, and an empty loop, since `bully` doesn't exist yet.

### 3. Submit the preemptor

```sh
kubectl -n sched-lab run bully --image=registry.k8s.io/pause:3.9 --restart=Never \
  --overrides='{"spec":{"priorityClassName":"academy-high","containers":[{"name":"pause","image":"registry.k8s.io/pause:3.9","resources":{"requests":{"cpu":"600m"}}}]}}'
```

:white_check_mark: **Expect:** a `Preempted` event on one or two `ballast` pods (`Preempted by pod <uid> on node <worker>`), the loop printing the worker's name as the nomination, and then `bully` bound to the worker.

### 4. Capture the sequence with timestamps

Record: nomination appears, victim gets a `deletionTimestamp`, victim gone, preemptor bound. Note the gap between the first and the last.

:white_check_mark: **Expect:** the whole sequence in a few seconds. Nomination and the victim's `deletionTimestamp` come within a second of each other, in either order: in 1.35 both the victim deletion and the status write are asynchronous. The bind comes after the victim is gone.

**Why:** a pause container exits on SIGTERM at once, so the victim is gone in a second or two, not its 30-second grace period. A real workload uses that whole period, and that's the honest reason for the design: the scheduling cycle can't block for thirty seconds waiting for a container to exit. So it publishes its intent and moves on to other pods.

### 5. Find the write

`PostFilter` is the extension point that picks the node. The nomination is written after it returns:

```sh
grep -n 'NominatedNodeName\|PostFilter' pkg/scheduler/framework/preemption/preemption.go | head -20
grep -n 'func (sched \*Scheduler) handleSchedulingFailure\|AddNominatedPod\|updatePod(' pkg/scheduler/schedule_one.go
```

:white_check_mark: **Expect:** `Preempt` in `preemption.go` returns a result naming the node. `handleSchedulingFailure` in `schedule_one.go` records it in memory with `AddNominatedPod`, then writes `status.nominatedNodeName` through `updatePod`.

**Why:** the nomination survives across attempts, and the preemptor is retried through the ordinary queue path: the same backoff and event-driven wake-up you've already measured. **Preemption is not a separate mechanism; it's one extension point plus a field.**

### 6. Find what protects the claim

Answer from the code: while `bully` holds a nomination and waits, **what stops a third, lower-priority pod from taking the space the victim freed?** It's not a lock.

```sh
grep -n 'func .*RunFilterPluginsWithNominatedPods\|func addGENominatedPods' pkg/scheduler/framework/runtime/framework.go
```

:white_check_mark: **Expect:** other pods' filters run with the nominated pods added to the node. The nominator in `pkg/scheduler/backend/queue/nominator.go` holds them, and `RunFilterPluginsWithNominatedPods` adds every nominated pod of equal or higher priority before checking fit.

**Why:** this is the same problem [`assume` solved](11-what-assume-buys.md), for a different gap in time.

## Takeaway

> The preemptor gets a nomination, not a node. The nomination holds the space while the victims leave, and an ordinary retry does the bind.

## Write down

- [ ] Your answer from step 1, scored against the code.
- [ ] The timestamped sequence.
- [ ] The `file:line` of the nomination write.
- [ ] The mechanism from step 6.

## Clean up

```sh
kubectl -n sched-lab delete pod bully --ignore-not-found
```

Leave the low-priority `ballast` and both PriorityClasses in place; [the next lab](26-selectvictimsonnode-and-a-pdb-that-forbids.md) needs them. **The topology stays.**

??? info "Resource notes"
    One preemption with one real victim on `pair`. It's the smallest true preemption the lab can produce, and it costs nothing above the standing 7.5GB. [The drill](35-5c2-preemption-with-real-victims.md) is where scarcity does the work, across three nodes.
