<a id="a-pod-that-is-never-considered"></a>
# `SchedulingGated` — a pod the scheduler declines to look at

!!! abstract "At a glance"
    **You will learn:** a pod carrying `spec.schedulingGates` never enters the active queue. It is held before any filter runs. It reports a distinct condition reason, it sits in a distinct queue in the metrics, and it produces **no** `FailedScheduling` event. That makes it the one pending state that can't be confused with "the cluster is full".

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the backlog drill](22-5c1-an-unschedulable-backlog.md), where every pending pod had a reason with a plugin's name on it. This one has none, because the extension point that holds it runs before the plugins that could refuse.

## Why this matters

A pending pod with no event has either not been seen by any scheduler or been gated. Knowing which one you're looking at saves a long hunt through capacity that was never the problem.

## Setup

### 1. Define the metrics helper

The scheduler's metrics are not in `kubectl get --raw /metrics`. Use the helper from [lab 13](13-why-the-bind-is-async.md):

```sh
smetrics() { ssh zain@10.10.10.130 "curl -sk -H 'Authorization: Bearer $(kubectl -n kube-system create token metrics-reader)' https://127.0.0.1:10259/metrics"; }
```

:white_check_mark: **Expect:** `smetrics | grep -c '^scheduler_'` prints a number above zero.

## Steps

### 1. Create a gated pod on an empty cluster

Empty the worker first, so there is no resource story at all:

```sh
kubectl -n sched-lab scale deployment ballast --replicas=0
kubectl -n sched-lab apply -f - <<'EOF'
apiVersion: v1
kind: Pod
metadata: {name: gated}
spec:
  schedulingGates:
  - name: academy.k3ii.dev/not-yet
  containers: [{name: pause, image: registry.k8s.io/pause:3.9}]
EOF
kubectl -n sched-lab get pod gated
kubectl -n sched-lab get pod gated -o jsonpath='{.status.conditions}{"\n"}'
kubectl -n sched-lab describe pod gated | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** status `SchedulingGated`, a `PodScheduled=False` condition with reason `SchedulingGated`, and **no events at all**.

**Why:** that silence is the diagnostic. A pod with no `FailedScheduling` event has either not been seen by any scheduler (the case in [lab 8](08-bind-a-pod-with-one-post.md)) or has been gated. Two causes, one symptom, and the condition reason separates them. The API server sets that condition, not the scheduler.

### 2. Find it in the metrics

```sh
smetrics | grep '^scheduler_pending_pods'
```

:white_check_mark: **Expect:** `scheduler_pending_pods{queue="gated"}` at `1`, and `unschedulable` at `0`.

### 3. Find the extension point that held it

Confirm from the source that it runs before the queue, not inside the scheduling cycle:

```sh
grep -rn 'PreEnqueue' staging/src/k8s.io/kube-scheduler/framework/interface.go pkg/scheduler/backend/queue/*.go | grep -v _test | head
grep -rn 'Spec.SchedulingGates\|EventsToRegister' pkg/scheduler/framework/plugins/schedulinggates/*.go | grep -v _test
```

Answer: which queue does a pod that fails `PreEnqueue` sit in, and what wakes it?

:white_check_mark: **Expect:** the `PreEnqueuePlugin` interface in the staging `interface.go`, and `runPreEnqueuePlugins` in `scheduling_queue.go`. A pod that fails it is parked in `unschedulablePods`, flagged as gated, which is why the metric says `gated`. It is woken by a pod update of type `UpdatePodSchedulingGatesEliminated`, the event the `SchedulingGates` plugin registers.

### 4. Try to add a gate to the existing pod

```sh
kubectl -n sched-lab patch pod gated --type=merge \
  -p '{"spec":{"schedulingGates":[{"name":"academy.k3ii.dev/not-yet"},{"name":"academy.k3ii.dev/second"}]}}'
```

:white_check_mark: **Expect:** refused, with a message ending `only deletion is allowed, but found new scheduling gate 'academy.k3ii.dev/second'`.

**Why:** on an existing pod, gates can only be removed. A gate is a one-way door: controllers open it, and none can close it again on a pod that's already been released.

### 5. Remove the gate and time it

Removal is the only change the API allows:

```sh
date +%T.%N
kubectl -n sched-lab patch pod gated --type=merge -p '{"spec":{"schedulingGates":null}}'
kubectl -n sched-lab get pod gated -o wide
```

:white_check_mark: **Expect:** the pod bound in well under a second.

**Why:** removing the last gate is a pod update that puts the pod straight into the active queue. There's no backoff, because there was never an attempt.

### 6. Say what gates are for

Read [KEP-3521](../../strands/source-reading.md#area-3-scheduler) for the motivation. Answer the module's question: what class of problem needs a pod to exist, be visible to controllers, and be *unschedulable by construction*, rather than not being created until it's ready?

:white_check_mark: **Expect:** an answer about something that must exist before the pod can be scheduled: quota accounting, a batch queue that admits jobs in order, or a resource another controller has to provision first. Name one concrete case. Say what the alternative, not creating the pod until it's ready, would cost the controller that has to remember it instead.

## Takeaway

> A gated pod is held before the queue. No plugin runs, so there's no event; the condition reason and the `gated` gauge are how you see it.

## Write down

- [ ] The condition reason, verbatim, and the gauge label.
- [ ] The API's refusal message from step 4.
- [ ] The answer to step 3, with `file:line`.
- [ ] Your concrete case from step 6.

## Clean up

```sh
kubectl -n sched-lab delete pod gated ballast --ignore-not-found
kubectl -n sched-lab delete deployment ballast --ignore-not-found
```

Module 5.5 wants a cluster with capacity, and every pod left here is capacity you'd spend the next lab wondering about. **The topology stays.**

??? info "Resource notes"
    One pause pod, on a cluster deliberately emptied first so the negative result is clear. 7.5GB total.
