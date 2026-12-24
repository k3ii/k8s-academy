<a id="what-the-node-actually-runs-for-pleg"></a>
# Which PLEG is on this node, and why the polling loop never leaves

!!! abstract "At a glance"
    **You will learn:** the node you just broke runs the generic, polling PLEG. The evented implementation lives in the same package behind a feature gate. Even with that gate on, the relist loop stays, as a safety net with a longer period, not as a fallback that is removed once events work.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the relist loop from lab 3](03-relist-and-the-threshold-it-checks.md) and [the failure from lab 4](04-pleg-is-not-healthy.md). One read comes from the live kubelet; the rest is on [`forge`](../../strands/lab-topologies.md#build-guest). Replace `pair-worker` with your worker's node name.

## Why this matters

This lab comes after the break because the break is the argument for keeping relist. An event stream can go silent when the runtime dies, and only a full relist can resynchronise the kubelet's picture. It is the same argument as [P4's level-triggered reconcile](../../phases/04-controllers.md#m4-1), reached from a different direction. [Module 6.5's `syncLoopIteration`](24-one-hundred-lines-of-select.md) makes it again at the top of the kubelet.

## Steps

### 1. Read the KEP against the code

Read KEP-3386 (item 6) with `pkg/kubelet/pleg/evented.go` open beside it. Answer [module 6.1's last question](../../phases/06-kubelet-node.md#m6-1), why relist is kept once events exist, from two places rather than from the KEP's summary:

- The CRI RPC that carries the events. Find it in the `api.proto` you read in [lab 2](02-one-pod-is-how-many-cri-calls.md), and find what `evented.go` does when that stream breaks.
- The relist period used when the evented path is on, against the generic one. Both are constants in `kubelet.go`, next to the ones you cited in lab 3:

```sh
cd ~/src/kubernetes
grep -n 'GetContainerEvents' staging/src/k8s.io/cri-api/pkg/apis/runtime/v1/api.proto
grep -n 'PlegRelist\|eventedPlegMaxStreamRetries' pkg/kubelet/kubelet.go
```

:white_check_mark: **Expect:**

- `rpc GetContainerEvents(GetEventsRequest) returns (stream ContainerEventResponse)`. When the stream fails, `evented.go` forces a relist and retries, up to `eventedPlegMaxStreamRetries` (5) times. Then it stops itself and puts the generic PLEG back on its normal 1-second period.
- `eventedPlegRelistPeriod = 300s` and `eventedPlegRelistThreshold = 10m`, against `1s` and `3m`. With events on, relist slows down 300 times but never stops.

### 2. Ask the node which PLEG it runs

```sh
kubectl get --raw /api/v1/nodes/pair-worker/proxy/configz | jq '.kubeletconfig.featureGates'
kubectl get --raw /api/v1/nodes/pair-worker/proxy/metrics | grep -E 'evented_pleg|kubelet_pleg_discard_events'
ssh zain@10.10.10.131 'sudo crictl version -o json | jq ".runtimeName, .runtimeVersion"'
```

:white_check_mark: **Expect:** `null` or a map without `EventedPLEG`, the `kubelet_evented_pleg_*` counters at zero, and containerd 2.x.

### 3. Decide what the missing key means

Is the gate absent because it is off, or because it is on by default and so not listed? The `featureGates` map in `configz` holds only the gates someone set, so a missing key is not an answer. Find the default in the source:

```sh
grep -n 'EventedPLEG: {' -A2 ~/src/kubernetes/pkg/features/kube_features.go
```

:white_check_mark: **Expect:** `Default: false, PreRelease: featuregate.Alpha`. The node runs the generic PLEG.

**Why:** the gate's maturity marker and default are the honest answer to "which PLEG is this". A KEP's `implementable` or `implemented` field describes upstream's intent, not your node.

### 4. Connect it to what you saw in lab 4

Write one sentence: why would an event-driven kubelet need relist after [lab 4](04-pleg-is-not-healthy.md)?

:white_check_mark: **Expect:** an answer along these lines. An event stream is a *stateful* connection to a process that can die. In lab 4 containerd was gone, the containers kept running, and the kubelet's picture froze. An event-driven kubelet would be stuck there with no way back. Relist resynchronises reality after the stream has lied by omission.

## Takeaway

> Events make the kubelet fast; relist keeps it correct. That is level-triggered reconciliation again.

## Write down

- [ ] Which PLEG this node runs, and the evidence (the gate default, not the KEP).
- [ ] The two periods with their `kubelet.go:line`.
- [ ] One sentence connecting relist to level-triggered reconciliation.

## Clean up

Nothing was created. **The topology stays.** [The QoS work](06-three-pods-three-classes.md) is next on it.
