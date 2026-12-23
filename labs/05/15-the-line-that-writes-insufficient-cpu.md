<a id="the-line-that-writes-insufficient-cpu"></a>
# `Insufficient cpu` — the exact line that writes it, and what it counted

!!! abstract "At a glance"
    **You will learn:** the message on a `Pending` pod is one string literal in `noderesources/fit.go`. The number it compares against is **allocatable minus the requests of pods already assigned to the node**, and neither term is what most people assume: it isn't the node's capacity, and it isn't what the pods actually use.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up. You've seen [the three rejection strings](06-three-rejections-three-plugins.md), which showed that events name plugins, and [`CycleState`](14-state-without-globals.md), where this plugin's precomputed half lives.

## Why this matters

`Insufficient cpu` is the most common reason a pod stays `Pending`, and the most commonly misread. This lab finds the line that writes it and proves both of its terms. The result, that a node can be 100% scheduled and 3% busy, underlies every capacity conversation in the rest of the curriculum. [Module 5.6](34-placement-that-differs-measurably.md) changes this plugin's `Score` half.

## Steps

### 1. Produce the message

Request more CPU than any node has:

```sh
kubectl -n sched-lab run greedy --image=registry.k8s.io/pause:3.9 --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"pause","image":"registry.k8s.io/pause:3.9","resources":{"requests":{"cpu":"8"}}}]}}'
kubectl -n sched-lab describe pod greedy | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** a `FailedScheduling` event with `0/2 nodes are available:` and `Insufficient cpu` among the reasons.

### 2. Find the line that wrote it

`fit.go` is about 31 KB at v1.35.0. Don't read it front to back; [the area is explicit](../../strands/source-reading.md#area-3-scheduler) that you enter it from a message:

```sh
grep -n 'Insufficient' pkg/scheduler/framework/plugins/noderesources/fit.go
```

:white_check_mark: **Expect:** `Reason: "Insufficient cpu"`, `"Insufficient memory"` and `"Insufficient ephemeral-storage"` as string literals in `fitsRequest`, and one `fmt.Sprintf("Insufficient %v", rName)` for every other resource.

**Why:** the three core resources have their own literal. Extended resources such as `nvidia.com/gpu` go through the one `Sprintf`, built from the resource name. That's why extended resources need no scheduler change at all.

### 3. Trace both numbers to their source

Read outward from the `Insufficient cpu` line until you have the function it's in, what supplies the "available" number and what supplies the "requested" number. Then chase "available" to its source:

```sh
grep -rn 'Allocatable\|NodeInfo{' pkg/scheduler/framework/types.go | head
```

`types.go` is [reference-only by design](../../strands/source-reading.md#area-3-scheduler). Look up `NodeInfo` and its `Requested` and `Allocatable` fields, and get out.

:white_check_mark: **Expect:** the test is `podRequest.MilliCPU > Allocatable.MilliCPU - Requested.MilliCPU`. `Allocatable` comes from the node's `status.allocatable`. `Requested` is the sum of the requests of pods assigned to the node, assumed pods included.

### 4. Prove that "requested" isn't "used"

Put a pod on a node that requests a lot and uses nothing, then ask both the scheduler and the node:

```sh
kubectl -n sched-lab run hoarder --image=registry.k8s.io/pause:3.9 \
  --overrides='{"spec":{"containers":[{"name":"pause","image":"registry.k8s.io/pause:3.9","resources":{"requests":{"cpu":"1500m"}}}]}}'
kubectl describe node <worker-node> | sed -n '/Allocated resources/,/^Events/p'
ssh zain@10.10.10.131 'uptime; cat /proc/loadavg'
```

:white_check_mark: **Expect:** a high CPU request percentage on the worker, and a load average of about zero.

**Why:** the scheduler is a bookkeeper of *promises*. It never looks at utilisation, so a cluster can be 100% scheduled and 3% busy at once.

### 5. Prove that "allocatable" isn't "capacity", and find the gap

```sh
kubectl get node <worker-node> -o jsonpath='{.status.capacity}{"\n"}{.status.allocatable}{"\n"}'
ssh zain@10.10.10.131 'sudo cat /var/lib/kubelet/config.yaml | grep -A4 -iE "reserved|evictionHard"'
kubectl get --raw /api/v1/nodes/<worker-node>/proxy/configz | tr ',' '\n' | grep -iE 'reserved|memory.available'
```

:white_check_mark: **Expect:**

- CPU allocatable equals CPU capacity. Memory allocatable is smaller by `100Mi` (`102400Ki`).
- The `grep` on `config.yaml` finds nothing: kubeadm sets no `systemReserved`, `kubeReserved` or `evictionHard`.
- `configz` shows the kubelet's running config: `"memory.available":"100Mi"`, the built-in default hard eviction threshold.

**Why:** the gap is the kubelet's, not the scheduler's. The scheduler never subtracts anything for the system; the node reports a number that already has. On a kubeadm node with no reservations, the only memory taken off is the eviction threshold, and it comes from the kubelet's defaults rather than any file.

### 6. Map the plugin's extension points

Which extension points does this one plugin register at, and what does each do? Check [your mapping](04-what-actually-runs-by-default.md) against the file:

```sh
grep -n 'var _ fwk\.' pkg/scheduler/framework/plugins/noderesources/fit.go
```

:white_check_mark: **Expect:** `PreFilter`, `Filter`, `PreScore` and `Score`, plus `EnqueueExtensions` (its queueing hints) and `Sign`. Note what `Score` computes: by default a `LeastAllocated` score over CPU and memory requests. [Module 5.6](34-placement-that-differs-measurably.md) changes exactly that.

## Takeaway

> The scheduler counts promises, not usage: `Insufficient cpu` means allocatable minus the requests already placed, and a node can be full while idle.

## Write down

- [ ] The message from step 1, verbatim, and the `file:line` of the `Insufficient cpu` literal.
- [ ] Both terms, "available" and "requested", defined in your own words.
- [ ] The capacity and allocatable numbers, with the reservation that explains the gap.
- [ ] The node's load in step 4 while it's "full".

## Clean up

```sh
kubectl -n sched-lab delete pod greedy hoarder --ignore-not-found
kubectl describe node <worker-node> | sed -n '/Allocated resources/,/^Events/p'
```

Confirm the worker no longer carries your reservations. If `hoarder`'s 1.5 CPU stays, the next module's pods won't fit and you'll misread the reason. The topology stays.

??? info "Resource notes"
    Two pause pods, one of which reserves 1.5 CPU on `pair`'s worker. 7.5GB total.
