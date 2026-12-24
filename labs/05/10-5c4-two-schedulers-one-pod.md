<a id="5c4-two-schedulers-one-pod"></a>
# 5.C4 — two schedulers, one pod: the race, then the recovery

!!! abstract "At a glance"
    **You will learn:** two schedulers claiming the same pods corrupt nothing, because the loser of every race gets a `409` from the `binding` subresource. A scheduler killed between deciding and binding loses nothing, because on restart it re-lists and the pod is still unbound. Both are properties of the *API*, not of the scheduler, and neither holds for a scheduler that writes its decision down somewhere else first.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, with [the from-scratch scheduler](09-two-hundred-lines-that-schedule.md) running and [the 409](08-bind-a-pod-with-one-post.md) already produced by hand. This is the phase's cheapest drill: two nodes, no scale.

## Why this matters

This is chaos drill [5.C4](../../phases/05-scheduler.md#chaos). In [lab 8](08-bind-a-pod-with-one-post.md) you saw the API server refuse a second bind. Here two real programs race for every pod, and then you kill one mid-burst. The result shows that the API server is the only arbiter, and why a scheduler needs no write-ahead log. [Lab 11](11-what-assume-buys.md) then shows the one piece of state the real scheduler *does* keep across a decision.

## Setup

### 1. Restart your scheduler under the default scheduler's name

Stop your scheduler, then run it as `default-scheduler`, so both programs believe every pod is theirs:

```sh
kubectl -n sched-lab delete deployment mine
go run ./cmd/toy-scheduler --kubeconfig=$HOME/.kube/config \
  --scheduler-name=default-scheduler -v=4 2>&1 | tee /tmp/toy.log
```

:white_check_mark: **Expect:** your scheduler starts and logs its informers syncing. The `mine` pods are gone.

### 2. Write your predictions down

Before the first pod, answer in ink:

1. Will any pod end up running on two nodes?
2. Will any pod be bound twice? If the second bind is refused, by whom?
3. Which scheduler will win more often, and why?

:white_check_mark: **Expect:** three written answers.

## Steps

### 1. Start the race

Submit a burst with no `schedulerName`, so both schedulers take it:

```sh
kubectl -n sched-lab create deployment race --image=registry.k8s.io/pause:3.9 --replicas=20
kubectl -n sched-lab get pods -o wide | awk '{print $7}' | sort | uniq -c
```

:white_check_mark: **Expect:** all 20 pods `Running`, spread across the nodes by whichever scheduler won each one.

### 2. Count the losses on both sides

Yours are in your own log. The real scheduler's are in its container log:

```sh
grep -ci 'conflict\|already assigned' /tmp/toy.log
ssh zain@10.10.10.130 'sudo crictl logs $(sudo crictl ps -q --name kube-scheduler) 2>&1 | grep -ci "conflict\|already assigned"'
```

:white_check_mark: **Expect:** a non-zero count on at least one side. The two counts add up to roughly the number of pods.

**Why:** both schedulers bind. The second bind of each pod is refused with the same `409` you produced by hand. **The API server is the arbiter, and there is no coordination anywhere else:** no lock, no lease, no agreement between the two programs.

### 3. Look for the thing that would be a real bug

A bug would be a pod whose `spec.nodeName` disagrees with the node it runs on, or two containers for one pod on two nodes:

```sh
kubectl -n sched-lab get pods -o custom-columns=NAME:.metadata.name,NODE:.spec.nodeName,HOST:.status.hostIP
ssh zain@10.10.10.131 'sudo crictl ps --name pause -o json | grep -c sandboxID'
```

:white_check_mark: **Expect:** no pod on two nodes, ever. Every `NODE` matches its `HOST`, and the container count on `.131` matches the pods the first command puts there.

**Why the win ratio is lopsided:** whichever program does less work per pod gets there first. Yours checks two resources; the real one runs a dozen plugins. A worse scheduler is a faster one. Keep that sentence for [module 5.3](12-one-pod-through-schedule-one.md).

### 4. Start the recovery half: kill your scheduler mid-burst

Delete the race, then stop your scheduler and restart it under its **own** name. The real scheduler is still running as `default-scheduler`, so a burst with no `schedulerName` would be scheduled by it before you could see anything unbound. This burst names your scheduler, so only yours can place it:

```sh
kubectl -n sched-lab delete deployment race
go run ./cmd/toy-scheduler --kubeconfig=$HOME/.kube/config -v=4
```

In a second session:

```sh
kubectl -n sched-lab apply -f - <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: {name: burst}
spec:
  replicas: 30
  selector: {matchLabels: {app: burst}}
  template:
    metadata: {labels: {app: burst}}
    spec:
      schedulerName: toy-scheduler
      containers:
      - name: pause
        image: registry.k8s.io/pause:3.9
EOF
```

Within the first second, press `Ctrl-\` in the scheduler's session. That sends `SIGQUIT`: Go prints a stack dump and the process dies where it was.

:white_check_mark: **Expect:** a goroutine dump, and the process exits. Some pods have a node and some don't.

:warning: **If every pod is already bound,** you were too slow. Delete `burst`, restart the scheduler, and try again.

### 5. Read the dump, then count the unbound pods

Find which function your scheduling loop was in when it died. Then look at the cluster with **nothing** scheduling your pods:

```sh
kubectl -n sched-lab get pods --field-selector spec.nodeName= | wc -l
```

:white_check_mark: **Expect:** a non-zero count (one more than the unbound pods, for the header line).

**Why:** the pods that had been decided but not bound look exactly like pods never looked at. **The decision existed only in a local variable.**

### 6. Restart it and time the catch-up

```sh
time go run ./cmd/toy-scheduler --kubeconfig=$HOME/.kube/config -v=4
```

Stop it with `Ctrl-C` once the last pod has a node.

:white_check_mark: **Expect:** every remaining pod gets a node soon after the informer's initial list. Nothing was lost.

**Why:** on restart the informer lists the unbound pods and they're scheduled. This is the same level-triggered property you produced against a dead control plane in [3.C4](../../phases/03-api-machinery.md#chaos), now from the other side. It's why a scheduler needs no write-ahead log.

One asterisk: the real scheduler *does* keep state across a decision, its cache of assumed pods, and losing that isn't free. What it costs is [the next lab](11-what-assume-buys.md).

## Takeaway

> The API server is the only arbiter. Two schedulers waste work but can't corrupt anything, and a scheduler that dies mid-decision loses nothing, because the decision was never written anywhere but the bind.

## Write down

- [ ] Your three predictions with the answers beside them.
- [ ] The two conflict counts, and the win ratio with its cause.
- [ ] The catch-up time after restart, and one sentence on what a scheduler would have to do to make a crash mid-cycle expensive.

## Clean up

```sh
kubectl -n sched-lab delete deployment burst
kubectl -n sched-lab get pods --field-selector spec.nodeName=
```

Stop the scheduler, and confirm no pod is left unbound. Restart it under its own default `--scheduler-name` (`toy-scheduler`) before moving on, or [the next lab](11-what-assume-buys.md) measures the wrong program. The topology stays.

??? info "Resource notes"
    Thirty pause pods on a two-node cluster is inside `pair`'s capacity, but not by much. If pods stay `Pending` with an `Insufficient` message, that's a real resource limit, not a bug in the drill. `pair` 5.0GB, `forge` 2560MB, 2.0GB margin.
