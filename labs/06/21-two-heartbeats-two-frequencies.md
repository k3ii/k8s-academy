<a id="two-heartbeats-two-frequencies"></a>
# Predict how long a dead node stays Ready, from four numbers you can read

!!! abstract "At a glance"
    **You will learn:** a node reports that it's alive in two ways, at two rates, for two readers. The delay before a dead node is noticed follows from four settings: three on the node, one on the controller manager. You compute it before you break anything.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with the worker's kubelet back on its default configuration after [lab 20](20-the-node-refuses-what-the-scheduler-allowed.md). Nothing else in this phase is needed.

## Why this matters

This lab is the prediction that [6.C2](22-6c2-the-kubelet-stops-the-pods-do-not.md) and [6.C1](23-6c1-the-node-vanishes.md) test, in two different ways. The detection latency decides how long a workload is unavailable after a node dies, and it's arithmetic you can do from settings you can read.

## Steps

### 1. Read KEP-589 and the node side

Read KEP-589, node heartbeat via Lease (item 18), for the *why*: what was expensive about the old mechanism, and what is written now instead. Then find the node side in `pkg/kubelet/nodestatus/` and the lease controller beside it. Answer: **which heartbeat does the node-lifecycle controller actually watch**, and what is the other one for?

:white_check_mark: **Expect:**

- The old heartbeat wrote the whole Node status every 10s. A Node object is large, so at a thousand nodes that's a lot of etcd writes. The Lease is a tiny object that carries a timestamp.
- The controller resets its timer when either one changes. In practice the Lease is what keeps a healthy node alive in its eyes. The full status carries the conditions and capacity.

### 2. Time both heartbeats

The Lease, sampled every 5 seconds for a minute:

```sh
kubectl -n kube-node-lease get lease pair-worker -o jsonpath='{.spec.renewTime}{"\n"}'
for i in $(seq 1 12); do
  kubectl -n kube-node-lease get lease pair-worker -o jsonpath='{.spec.renewTime}{"\t"}{.spec.leaseDurationSeconds}{"\n"}'
  sleep 5
done
```

The Node's `Ready` heartbeat, sampled every 15 seconds:

```sh
for i in $(seq 1 6); do
  kubectl get node pair-worker -o jsonpath='{.status.conditions[?(@.type=="Ready")].lastHeartbeatTime}{"\n"}'
  sleep 15
done
```

:white_check_mark: **Expect:**

- `renewTime` moving on by 10s, so each value shows up about twice. `leaseDurationSeconds` is `40`.
- `lastHeartbeatTime` the same in all six samples, or changing once. It moves about every 5 minutes, or when a condition changes.

**Why:** the kubelet renews the Lease every quarter of its duration (`nodeLeaseRenewIntervalFraction = 0.25` in `kubelet.go`). It checks its status every 10s but only writes it when something changed or 5 minutes have passed. That asymmetry is the whole KEP: the cheap write is frequent, and the expensive one is rare.

### 3. Collect the four numbers

```sh
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/configz" \
  | jq '.kubeletconfig | {nodeStatusUpdateFrequency, nodeStatusReportFrequency, nodeLeaseDurationSeconds}'
ssh zain@10.10.10.130 'sudo grep -e node-monitor -e "node-monitor-grace-period" /etc/kubernetes/manifests/kube-controller-manager.yaml || echo "not set — find the default"'
```

If the grace period isn't on the command line, it's a default. Find it in the source rather than in a blog post, and cite the file. The flag is registered in `cmd/kube-controller-manager/app/options/nodelifecyclecontroller.go`; the value is set in `pkg/controller/nodelifecycle/config/v1alpha1/defaults.go`.

:white_check_mark: **Expect:**

- `nodeStatusUpdateFrequency: 10s`, `nodeStatusReportFrequency: 5m0s`, `nodeLeaseDurationSeconds: 40`.
- `not set — find the default`, and a default `--node-monitor-grace-period` of **50s**. It was 40s before 1.32, which is the number older material quotes. The controller checks every 5s (`--node-monitor-period`).

### 4. Compute the two latencies

Compute the worst case from the moment a node dies to the moment `Ready` becomes `Unknown`. Write it as one number with the arithmetic beside it.

Then compute a second number: how long until the pods on that node are marked for deletion. That's a *different* controller with its own timer. Look at any pod's tolerations to find it:

```sh
kubectl -n kube-system get pod -l k8s-app=kube-dns -o jsonpath='{.items[0].spec.tolerations}' | jq
```

:white_check_mark: **Expect:**

- `Ready=Unknown` about 50s after the last Lease renewal the controller saw, plus up to 5s for its next check. That's 40 to 60 seconds after the node dies, depending on where in its 10s renew cycle it died.
- Tolerations for `node.kubernetes.io/not-ready` and `node.kubernetes.io/unreachable` with `tolerationSeconds: 300`. The `DefaultTolerationSeconds` admission plugin adds them to every pod that doesn't set its own.
- So pods are marked for deletion about 5 minutes after `Unknown`, by the taint-eviction controller. That's roughly 6 minutes after the node dies.

**Why:** the gap between "the node is Unknown" and "its pods are gone" is deliberate. It's the number that decides how long a workload is unavailable after a node dies. [6.C1](23-6c1-the-node-vanishes.md) measures it for real.

## Takeaway

> The Lease says "alive" every 10 seconds; the Node status says "what" every 5 minutes. Detection takes the 50-second grace period, and eviction waits 5 minutes more.

## Write down

- [ ] The four settings with their sources.
- [ ] The two computed latencies, with the arithmetic.
- [ ] One sentence naming the controller that owns each latency. [The chaos table's 6.C1 row](../../phases/06-kubelet-node.md#chaos) asks you to explain the latency from this mechanism. This is the explanation, written before the evidence.

## Clean up

Nothing was created. **The topology stays**: the next two labs test these numbers.

??? info "Resource notes"
    Reading only.
