<a id="the-tracker-between-two-syncs"></a>
# Make the pending-changes counter sit above zero, and cite the code that drains it

!!! abstract "At a glance"
    **You will learn:** `kubeproxy_sync_proxy_rules_endpoint_changes_pending` can be driven above zero and held there, and kube-proxy accounts for more *changes* than the *syncs* it performs. Both facts are the reason `endpointschangetracker.go` exists at all, and both are countable from the metrics endpoint. **This repays the last of [P6's three owed citations](../../phases/06-kubelet-node.md#capstone)**, by confirming the file [lab 14](14-the-model-files-before-the-machine.md) read against a running proxy.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [lab 14](14-the-model-files-before-the-machine.md) for the reading, [lab 17](17-the-same-service-as-a-verdict-map.md) for the backend now in use, and the `svc` namespace those labs left running.

## Why this matters

P6's trace watched an endpoint disappear and the rules change, with nothing in between. The tracker is the in-between: it collects changes as they arrive and hands them over in one batch. Here you watch the batch fill and empty.

## Setup

### 1. Read the counters

kube-proxy's metrics are on port `10249`, bound to localhost by default, so read them from the node rather than through a Service:

```sh
ssh zain@10.10.10.131 'curl -s http://127.0.0.1:10249/metrics | grep -E "^kubeproxy_sync_proxy_rules_(endpoint|service)_changes|^kubeproxy_sync_proxy_rules_last_timestamp|^kubeproxy_sync_proxy_rules_duration_seconds_count"'
```

:white_check_mark: **Expect:** `endpoint_changes_pending 0`, `service_changes_pending 0`, both `_total` counters, a last-sync timestamp, and a sync count.

### 2. Slow the proxy down

Do it deliberately, so the accumulation window is wide enough to see with a one-second `watch`, without a scrape pipeline. Save the original first:

```sh
kubectl -n kube-system get cm kube-proxy -o jsonpath='{.data.config\.conf}' > /tmp/kp.conf
cp /tmp/kp.conf /tmp/kp.conf.orig
grep -n 'minSyncPeriod\|syncPeriod' /tmp/kp.conf
sed -i 's/^\( *minSyncPeriod:\).*/\1 15s/' /tmp/kp.conf
kubectl -n kube-system create cm kube-proxy --from-file=config.conf=/tmp/kp.conf \
  --from-file=kubeconfig.conf=<(kubectl -n kube-system get cm kube-proxy -o jsonpath='{.data.kubeconfig\.conf}') \
  --dry-run=client -o yaml | kubectl apply -f -
kubectl -n kube-system rollout restart ds kube-proxy && kubectl -n kube-system rollout status ds kube-proxy
```

:white_check_mark: **Expect:** the `grep` shows `minSyncPeriod` once per backend (kubeadm writes `0s`, which means the 1s default) and `syncPeriod: 30s`. The rollout completes, and `mode` is still `nftables`.

## Steps

### 1. Watch in one terminal, churn in another

```sh
ssh -t zain@10.10.10.131 'watch -n1 "curl -s http://127.0.0.1:10249/metrics | grep -E \"changes_pending|changes_total|duration_seconds_count\""'
```

```sh
kubectl -n svc scale deployment web --replicas=12; sleep 2
kubectl -n svc scale deployment web --replicas=3
kubectl -n svc delete pod -l app=web --wait=false
```

Take three numbers before and after, and put them in a table: `endpoint_changes_total`, `duration_seconds_count` (the number of syncs), and the peak `endpoint_changes_pending` you saw.

:white_check_mark: **Expect:**

- `pending` climbs into double figures, then drops to `0` in one step, not gradually;
- `changes_total` exceeds the number of syncs by a wide margin;
- `service_changes_total` doesn't move.

**Why:** the single step **is** the checkout. The tracker hands the backend everything it has accumulated, in one call, and starts again from empty. The ratio of changes to syncs is the compression the tracker buys, and with `minSyncPeriod: 15s` you can make it as large as you like.

`service_changes_total` stays still because twelve pods came and went and the Service was never touched. Two trackers, two independent streams, one sync, and [lab 14's](14-the-model-files-before-the-machine.md) service-port key is what joins them.

### 2. Compare the sync duration to the batch size

:white_check_mark: **Expect:** the sync duration almost unaffected by how many changes were in the batch, on this cluster.

**Why:** that is a fact about nftables, not about the tracker. [Lab 17's](17-the-same-service-as-a-verdict-map.md) second structural reason says the update is a delta, so a batch of twelve endpoint changes is twelve map-element operations, not a full rewrite. Say so explicitly. On the iptables backend the same experiment gives a different shape, and the difference is the point of having read both.

### 3. Run the negative control

A counter that only ever goes up proves less than one you have seen stay still:

```sh
ssh zain@10.10.10.131 'curl -s http://127.0.0.1:10249/metrics | grep -E "changes_total|duration_seconds_count"'
sleep 30
ssh zain@10.10.10.131 'curl -s http://127.0.0.1:10249/metrics | grep -E "changes_total|duration_seconds_count"'
```

:white_check_mark: **Expect:** nothing has changed in the cluster, and **`duration_seconds_count` hasn't moved either.**

**Why:** in this release kube-proxy has no 30-second periodic resync. It syncs when a tracker has a change, retries after `syncPeriod` only if a sync failed, and otherwise runs a full resync once an hour (`FullSyncPeriod` in `pkg/proxy/util/utils.go`). Find the runner call in `nftables/proxier.go` that takes those three intervals. So a rule somebody deleted by hand doesn't come back on a 30-second timer. It comes back at the next sync, whatever triggers it. [Lab 19](19-7c3-delete-one-endpoint-rule.md) turns that into a drill.

## Takeaway

> kube-proxy doesn't sync once per change: the tracker batches changes between syncs, and the backend takes delivery of all of them in one call.

## Write down

- [ ] The before/after table, and the changes-to-syncs ratio.
- [ ] The `file:line` of the checkout method in `endpointschangetracker.go`, with the commit.
- [ ] One sentence for P6: *kube-proxy's change tracker picks up the watch event*, now with a line number, a counter and a measured batch size.
- [ ] What actually triggers a sync, from step 3, as one sentence.

## Clean up

Put `minSyncPeriod` back, or [lab 19](19-7c3-delete-one-endpoint-rule.md) will be measuring your edit rather than the default. Re-apply the saved original:

```sh
kubectl -n kube-system create cm kube-proxy --from-file=config.conf=/tmp/kp.conf.orig \
  --from-file=kubeconfig.conf=<(kubectl -n kube-system get cm kube-proxy -o jsonpath='{.data.kubeconfig\.conf}') \
  --dry-run=client -o yaml | kubectl apply -f -
kubectl -n kube-system rollout restart ds kube-proxy && kubectl -n kube-system rollout status ds kube-proxy
kubectl -n kube-system get cm kube-proxy -o jsonpath='{.data.config\.conf}' | grep -E 'minSyncPeriod|^ *mode:'
kubectl -n kube-system logs -l k8s-app=kube-proxy --tail=5 | grep -i sync
```

:white_check_mark: **Expect:** `minSyncPeriod: 0s` again and `mode: "nftables"`.

Leave the `svc` namespace and its three pods. **The topology stays.**

??? info "Resource notes"
    Twelve short-lived `agnhost` pods for a couple of seconds, back down to three. Peak around 180 MiB on the worker, well inside its 2048MB, and gone before the next lab.
