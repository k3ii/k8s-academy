<a id="what-assume-buys"></a>
# The node that fits ten times because the cache has not caught up

!!! abstract "At a glance"
    **You will learn:** a scheduler that computes fit from its informer cache alone overcommits a node under a burst, because the pods it bound moments ago aren't in that cache yet. The real scheduler avoids this with one step you didn't implement. The failure shows up not as a scheduling error but as a **kubelet rejection**, seconds later, on the wrong side of the system.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, with [the from-scratch scheduler](09-two-hundred-lines-that-schedule.md) running under its own name (`toy-scheduler`). Its `fit.go` reads assigned pods from the lister; that's the part under test.

## Why this matters

This is module 5.2's write-down, and the reason [the boundary you drew](03-two-cycles-not-one.md) has a cache operation on it. [Lab 10](10-5c4-two-schedulers-one-pod.md) showed a scheduler can lose its decisions for free. This lab shows the one thing the real scheduler remembers between deciding and binding, and what goes wrong without it. **`assume` is a correctness mechanism that looks like a performance one.**

## Setup

### 1. Find the worker's allocatable CPU and memory

Pick a request that divides the worker into a small number of pods, so being wrong once is visible:

```sh
kubectl get node <worker-node> -o jsonpath='{.status.allocatable.cpu}{"\n"}{.status.allocatable.memory}{"\n"}'
kubectl -n sched-lab get pods -o custom-columns=NAME:.metadata.name,NODE:.spec.nodeName,CPU:'.spec.containers[*].resources.requests.cpu'
```

:white_check_mark: **Expect:** the worker's allocatable CPU and memory, and the pods already in `sched-lab` with their CPU requests. Work out how many `400m` pods fit on the worker.

## Steps

### 1. Submit the burst in one write

One write makes every pod appear in the informer within the same few milliseconds:

```sh
kubectl -n sched-lab apply -f - <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: {name: burst}
spec:
  replicas: 12
  selector: {matchLabels: {app: burst}}
  template:
    metadata: {labels: {app: burst}}
    spec:
      schedulerName: toy-scheduler
      containers:
      - name: pause
        image: registry.k8s.io/pause:3.9
        resources: {requests: {cpu: 400m, memory: 128Mi}}
EOF
```

:white_check_mark: **Expect:** `deployment.apps/burst created`, and your scheduler logs a bind for each pod.

### 2. Watch where they land and what happens next

```sh
kubectl -n sched-lab get pods -o wide -w
```

:white_check_mark: **Expect:** far more pods bound to one node than fit. Some go `Running`; the excess go to `Failed` a few seconds after being bound.

### 3. Compare what you placed with what the node has

```sh
kubectl describe node <worker-node> | sed -n '/Allocated resources/,/^Events/p'
kubectl -n sched-lab get pods -o wide | grep -c <worker-node>
```

:white_check_mark: **Expect:** more `burst` pods bound to the worker than its allocatable CPU allows.

### 4. Read the status of the pods that didn't start

```sh
kubectl -n sched-lab get pods -o custom-columns=NAME:.metadata.name,PHASE:.status.phase,REASON:.status.reason,MSG:.status.message | grep -v Running
```

:white_check_mark: **Expect:** phase `Failed` with a reason from the **kubelet**, not the scheduler, such as `OutOfcpu`, and a message saying the node didn't have enough resources.

**Why:** the node admits pods only up to its own accounting, and rejects the rest after they've already been bound to it. The scheduler was satisfied, the API server was satisfied, and the component that said no is the one that can't reschedule anything.

### 5. Find the step you're missing

In the real scheduler, look for the call made **between** choosing a node and returning from the scheduling cycle:

```sh
grep -n 'assume\|Assume' pkg/scheduler/schedule_one.go | head
grep -n 'func (cache \*cacheImpl) \(AssumePod\|ForgetPod\|FinishBinding\|AddPod\|cleanupAssumedPods\)' pkg/scheduler/backend/cache/cache.go
```

Answer three questions from that code:

1. What does the cache hold for an assumed pod?
2. What removes it if the bind fails?
3. What removes it in the normal case, when the bind succeeded and the pod will arrive through the informer by itself?

:white_check_mark: **Expect:** `sched.assume` in `schedulingCycle` calls `Cache.AssumePod`, which adds the pod to its node's accounting as if it were already bound. `ForgetPod` undoes that on failure, and `FinishBinding` marks the binding done.

**Why the third answer is subtle:** the assumed entry must survive until the *real* pod arrives, and something has to notice that it did. That's `AddPod`: when the informer delivers the bound pod, it finds the assumed entry and replaces it with the real one.

### 6. Fix your own scheduler, and run again

Add the smallest version: a map from node name to the requests of pods you've bound but not yet seen in the lister. Add to it at bind time, and remove from it when the informer delivers the pod with that node set. Delete `burst`, then repeat step 1.

:white_check_mark: **Expect:** no overcommit and no `Failed` pods on a two-node cluster. The time per pod is unchanged; the number of pods placed correctly per burst isn't.

**Why the real version is more complicated than yours:** yours is a map that one goroutine reads and writes. In the real scheduler [the binding cycle runs concurrently](03-two-cycles-not-one.md), so the cache needs a lock and the assumed state has to survive into another goroutine.

## Takeaway

> `assume` is a correctness mechanism that looks like a performance one. Without it, a fast scheduler overcommits, and the kubelet finds out after the bind.

## Write down

- [ ] The two placement counts, before and after step 6.
- [ ] The kubelet's rejection reason, verbatim.
- [ ] The answers to the three questions in step 5, with `file:line`.
- [ ] One sentence on what would go wrong with your map if the bind POST failed and you didn't remove the entry.

## Clean up

```sh
kubectl -n sched-lab delete deployment burst
kubectl -n sched-lab delete pod --field-selector status.phase=Failed
```

Failed pods aren't garbage-collected promptly, and they'd distort the counts in [module 5.3](12-one-pod-through-schedule-one.md). The topology stays.

??? info "Resource notes"
    Twelve pause pods, deliberately over-requesting. No build beyond your own artifact. 7.5GB total.
