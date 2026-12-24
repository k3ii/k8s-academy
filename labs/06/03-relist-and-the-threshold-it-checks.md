<a id="relist-and-the-threshold-it-checks"></a>
# The one loop in the kubelet that fits in your head, and the deadline it holds itself to

!!! abstract "At a glance"
    **You will learn:** `relist` is one periodic loop that diffs the runtime's whole pod list against its last snapshot. The PLEG health check every operator has met is only "how long since that loop last finished". You read the number live from the node's metrics and compare it with the constant in the source.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the CRI call sequence from lab 2](02-one-pod-is-how-many-cri-calls.md). Read on [`forge`](../../strands/lab-topologies.md#build-guest); measure from the worker's kubelet. Replace `pair-worker` below with your worker's name from `kubectl get nodes`.

## Why this matters

Relist is the consumer of `ListPodSandbox` and `ListContainers`. The calls you counted for one pod in [lab 2](02-one-pod-is-how-many-cri-calls.md) are the calls this loop makes about *every* pod, once a second. [Lab 4](04-pleg-is-not-healthy.md) breaks the loop on purpose, and that only means something if you have the threshold written down first.

## Steps

### 1. Read the design doc

Read the doc before the code, per [Area 7's rule](../../strands/source-reading.md#area-7-kubelet): `~/src/design-proposals-archive/node/pod-lifecycle-event-generator.md` (item 4). Answer [module 6.1's PLEG question](../../phases/06-kubelet-node.md#m6-1): what did per-pod polling cost, and what does relist emit instead of a per-pod status?

:white_check_mark: **Expect:** two sentences. Per-pod polling made one runtime call per pod per period. Relist makes one list call for the whole node and emits lifecycle *events*.

### 2. Read the interface

Read `pkg/kubelet/pleg/pleg.go` (about 4 KB) whole. It is the frame.

:white_check_mark: **Expect:** an interface, a channel of `PodLifecycleEvent`, and the event types (`ContainerStarted`, `ContainerDied`, `ContainerRemoved`, `PodSync`, `ContainerChanged`, `ConditionMet`).

### 3. Read the loop and answer three questions

Read `pkg/kubelet/pleg/generic.go` (⭐, about 22 KB): `Start`, `Relist`, `Healthy`, and the `podRecords` cache. The two durations are not set in this file. `generic.go` gets them in a `RelistDuration`, and the constants are in `pkg/kubelet/kubelet.go`:

```sh
cd ~/src/kubernetes
grep -n 'PlegRelist' pkg/kubelet/kubelet.go
grep -n 'func (g \*GenericPLEG) Healthy' -A14 pkg/kubelet/pleg/generic.go
```

Answer each with `file:line`:

- Which two constants set the relist **period** and the health **threshold**, and what is the ratio between them?
- Where does the loop decide that a container transition is worth an event, and what happens to a container that changed twice between two relists?
- What does `Healthy()` compare, and against which timestamp?

:white_check_mark: **Expect:**

- `genericPlegRelistPeriod = 1s` and `genericPlegRelistThreshold = 3m` in `kubelet.go`, a ratio of 180.
- `generateEvents` compares only the old and new state. Two changes between relists collapse into one, or into none if the container ends where it started.
- `Healthy()` takes `g.clock.Since(relistTime)` and fails when it exceeds `RelistThreshold`. `relistTime` is stamped only after `GetPods` succeeds.

### 4. Measure the idle loop

```sh
kubectl get --raw /api/v1/nodes/pair-worker/proxy/metrics | grep -E '^kubelet_pleg'
```

:white_check_mark: **Expect:** `kubelet_pleg_relist_duration_seconds`, `kubelet_pleg_relist_interval_seconds`, `kubelet_pleg_discard_events` and `kubelet_pleg_last_seen_seconds`. The mean duration (`_sum / _count`) is in the low milliseconds.

### 5. Measure it again under churn

```sh
kubectl create ns pleg-lab
kubectl -n pleg-lab create deployment churn --image=registry.k8s.io/pause:3.10 --replicas=12
kubectl -n pleg-lab scale deployment churn --replicas=0
kubectl -n pleg-lab scale deployment churn --replicas=12
kubectl get --raw /api/v1/nodes/pair-worker/proxy/metrics | grep -E 'kubelet_pleg_relist_duration_seconds_(sum|count)|kubelet_pleg_relist_interval'
```

:white_check_mark: **Expect:** the mean relist duration rises by a visible multiple during the scale-up.

**Why:** the threshold is 180 times the period, and several orders of magnitude above any duration you measured. So the check is not a latency target. It is a liveness test for a loop that has stopped entirely. That is why `PLEG is not healthy` almost never means "slow" and almost always means "the runtime is not answering".

### 6. Watch the loop's heartbeat

Watch `kubelet_pleg_last_seen_seconds` against the clock for a few seconds:

```sh
watch -n1 "kubectl get --raw /api/v1/nodes/pair-worker/proxy/metrics | grep '^kubelet_pleg_last_seen_seconds'; date +%s"
```

:white_check_mark: **Expect:** the value stays within a second or two of `date +%s`.

## Takeaway

> `PLEG is not healthy` means one loop has not finished a relist for 3 minutes. It is a liveness check, not a latency check.

## Write down

- [ ] The phase's [6.1 write-down](../../phases/06-kubelet-node.md#checklist): the relist loop in one paragraph.
- [ ] The `file:line` of the threshold constant and of the comparison in `Healthy()`.
- [ ] Your measured mean duration, and its ratio to the threshold. [Lab 4](04-pleg-is-not-healthy.md) makes this number matter.

## Clean up

```sh
kubectl delete ns pleg-lab
```

**The topology stays.**

??? info "Resource notes"
    Twelve `pause` pods are a few MB each and are the cheapest churn there is. This lab measures the *kubelet's* loop. Twelve real workloads on a 2048MB worker would measure memory pressure instead. Use `pause` for the rest of the phase unless the lab is about memory.
