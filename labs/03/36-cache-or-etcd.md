<a id="cache-or-etcd"></a>
# Which of your reads reached etcd

!!! abstract "At a glance"
    **You will learn:** for any `GET` or `LIST`, you can say in advance whether the watch cache or etcd serves it, from the request's parameters alone. You'll also see how a fully consistent read can be served from the cache without breaking consistency, and you'll watch that mechanism work.

    **Before you start:** [the ring](33-overflow-the-ring.md) and [the two-layer comparison](34-the-same-failure-two-layers.md) showed that both sources exist. The reading is [KEP-2340](../../phases/03-api-machinery.md#m3-5). This lab runs on [`pair`](../../strands/lab-topologies.md#pair), continued.

## Why this matters

A list that goes to etcd costs etcd a full range read. A list served from the cache costs etcd almost nothing. On a big cluster that difference decides whether etcd stays healthy. Most people learn one rule, "`resourceVersion=0` hits the cache", and guess the rest. Here you predict every case from the source, then check your table against the apiserver's metrics.

## Setup

### 1. Fill in the prediction table before you touch the cluster

Read `staging/src/k8s.io/apiserver/pkg/storage/cacher/delegator.go` and `cacher/delegator/interface.go` (`ShouldDelegateList`). Fill in your answers:

| Request | Cache or etcd? | Which line decides |
|---|---|---|
| `GET /api/v1/namespaces/x/configmaps/c` | | |
| `LIST ...?resourceVersion=0` | | |
| `LIST ...` with no `resourceVersion` | | |
| `LIST ...?resourceVersion=0&limit=5` | | |
| `LIST ...?resourceVersion=<recent>&resourceVersionMatch=NotOlderThan` | | |
| `LIST ...?resourceVersion=<exact>&resourceVersionMatch=Exact` | | |
| `LIST ...?labelSelector=a=b` | | |

Two of these trip up most people, and `limit` is one of them. Commit to the table in writing first. A table filled in after reading the metrics teaches nothing.

:white_check_mark: **Expect:** seven predictions, each with a line number.

## Steps

### 1. Create 200 ConfigMaps

```sh
kubectl create ns reads
for i in $(seq 1 200); do kubectl -n reads create cm c$i --from-literal=k=v >/dev/null; done
kubectl -n reads label cm c1 a=b
```

:white_check_mark: **Expect:** `kubectl -n reads get cm --no-headers | wc -l` prints `201` (your 200 plus `kube-root-ca.crt`).

### 2. Measure each request

Take a metrics snapshot, run one request, take another snapshot and diff them. You'll do this seven times, so put it in a function:

```sh
snap() { kubectl get --raw /metrics | grep -E '^etcd_request_duration_seconds_count|^apiserver_cache_list_total|^apiserver_watch_cache_consistent_read_total|^apiserver_watch_cache_read_wait_seconds_count' | grep configmaps | sort; }
try() { snap > /tmp/a; kubectl get --raw "$1" >/dev/null; snap > /tmp/b; diff /tmp/a /tmp/b; }
try "/api/v1/namespaces/reads/configmaps?resourceVersion=0"
```

Metric names change between releases. Check which ones your apiserver exports with `kubectl get --raw /metrics | grep -i cache`, and note which you used.

:white_check_mark: **Expect:** for each request, either `apiserver_cache_list_total` goes up (cache) or `etcd_request_duration_seconds_count{operation="list"}` goes up (etcd). Some requests move both.

**Why:** `apiserver_cache_list_total` counts lists the cache served. `etcd_request_duration_seconds_count` counts requests the apiserver sent to etcd, labelled by operation.

### 3. Score your table

:white_check_mark: **Expect:** on 1.35:

- `GET` with no `resourceVersion` goes to etcd. Single-object reads are not served from cache unless you give a version.
- `resourceVersion=0` is served from the cache, and `limit` is **ignored**. You get all 201 items, not 5.
- `NotOlderThan` is served from the cache.
- `Exact` is served from a cache snapshot if the cache still has one at that version. Otherwise it goes to etcd.
- No `resourceVersion`, with or without `labelSelector` or `limit`, is a consistent read served from the cache. etcd sees one small request, not the full list.

### 4. Find the consistent-read mechanism

Find in the cacher code how a consistent read is served from the cache at all. Look for `GetCurrentResourceVersion` and the wait that follows it. Then find which etcd feature keeps that wait short. Check the metrics:

```sh
kubectl get --raw /metrics | grep -E '^apiserver_watch_cache_consistent_read_total'
```

:white_check_mark: **Expect:** `apiserver_watch_cache_consistent_read_total{fallback="false",success="true",...}` is non-zero.

**Why:** the cache asks etcd for its current revision with a one-key list. It then waits until its own data reaches that revision and serves the list locally. etcd's progress notifications (`RequestWatchProgress`) make sure the cache learns the latest revision quickly even when nothing is changing. On 1.35 this is GA (`ConsistentListFromCache`) and can't be switched off, so there is no feature gate to check in the manifest.

### 5. Watch the wait move

With a write loop running against ConfigMaps, run consistent reads in a tight loop:

```sh
( while :; do kubectl -n reads annotate cm c2 t=$RANDOM --overwrite >/dev/null; done ) &
for i in $(seq 1 50); do kubectl get --raw /api/v1/namespaces/reads/configmaps >/dev/null; done
kubectl get --raw /metrics | grep -E '^apiserver_watch_cache_read_wait_seconds_(count|sum)'
kill %1
```

:white_check_mark: **Expect:** `apiserver_watch_cache_read_wait_seconds_count` goes up by about 50. The sum divided by the count is a few milliseconds.

:warning: **If `fallback="true"` goes up instead**, the cache didn't catch up in time and the read went to etcd. Say so in your notes. A negative result you can explain is still an answer.

## Takeaway

> A consistent read no longer has to mean a full read from etcd. The cache asks etcd where "now" is, waits to get there, and serves the list itself.

## Write down

- [ ] The table, with your predictions and the actual results.
- [ ] The two rows you got wrong.
- [ ] The consistent-read mechanism in one sentence, with its `file:line`.
- [ ] One line for [Phase 4](../../phases/04-controllers.md): on 1.35, an informer starts with a watch using `sendInitialEvents=true` (WatchList, on by default in client-go). The older pattern, a `resourceVersion=0` list then a watch, is the fallback. Both are served from the cache.

??? question "Check yourself"
    Why does `limit=5` with `resourceVersion=0` return all 201 items?

    ??? success "Answer"
        A `resourceVersion=0` list is served from the cache, and the apiserver ignores `limit` for it. Paging needs a stable snapshot and a continue token. "Any version is fine" doesn't give the server a version to page through.

## Clean up

```sh
jobs -p | xargs -r kill
kubectl delete ns reads
```

**Keep `pair` running.** [Server-side apply](37-managedfields-and-a-conflict.md) is next.
