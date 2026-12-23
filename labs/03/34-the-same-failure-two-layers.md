<a id="the-same-failure-two-layers"></a>
# Two `too old` errors, one status code, different causes

!!! abstract "At a glance"
    **You will learn:** the watch cache and etcd each produce a `410 Expired`, for different reasons. The two messages are worded differently, but a client is meant to branch only on the code and reason, so it treats both the same way. The server can tell them apart. You produce each one without the other.

    **Before you start:** [the ring overflow](33-overflow-the-ring.md) gave you the cache-layer error. [Phase 2's compaction work](../../phases/02-etcd.md#m2-2) gave you the etcd-layer one, on an etcd with no Kubernetes near it. This lab finishes the write-down for [module 3.5](../../phases/03-api-machinery.md#m3-5). It runs on [`pair`](../../strands/lab-topologies.md#pair), continued.

## Why this matters

When a client sees `410`, two very different things could have happened. Either the apiserver's watch cache moved on, or etcd threw the history away. The fix on the client side is the same: re-list and resume. The diagnosis on the server side is not. This lab puts the two errors side by side so you know which component said what, and where to look to tell them apart.

## Setup

### 1. Define an `etcdctl` helper and a proxy

Every etcd command below runs on `.130` with the kubeadm etcd certs. A proxy lets `curl` show you the raw response body, which `kubectl get --raw` hides on errors.

```sh
E() { ssh zain@10.10.10.130 "sudo ETCDCTL_API=3 etcdctl \
  --cacert /etc/kubernetes/pki/etcd/ca.crt --cert /etc/kubernetes/pki/etcd/server.crt \
  --key /etc/kubernetes/pki/etcd/server.key $*"; }
kubectl proxy --port=8001 >/dev/null 2>&1 &
```

:white_check_mark: **Expect:** `E endpoint status -w table` prints one row, and `curl -s localhost:8001/version` prints JSON.

## Steps

### 1. Produce the cache-layer error, with no compaction involved

Repeat steps 1–3 of [the ring overflow](33-overflow-the-ring.md). Keep the evicted resource version in `$RV`. Then save the error event and read etcd's compaction state:

```sh
curl -sN "localhost:8001/api/v1/namespaces/ring/configmaps?watch=true&resourceVersion=$RV" \
  | head -1 > /tmp/cache-410.json
jq . /tmp/cache-410.json
E get compact_rev_key --print-value-only
E endpoint status -w json | jq '.[0].Status.header.revision'
```

:white_check_mark: **Expect:**

- One `ERROR` event. Its `object` is a `Status` with `code: 410`, `reason: Expired` and a message like `too old resource version: 51234 (51800)`.
- The `compact_rev_key` value is **lower** than `$RV`. etcd still has that revision. Only the cache has dropped it.

**Why:** the first number is the version you asked for. The second is one less than the oldest version the cache still holds. The cache wrote this message in `storage/cacher/watch_cache.go`. etcd was never asked.

:warning: **If `compact_rev_key` is already above `$RV`**, too much time passed. A kubeadm apiserver compacts etcd every 5 minutes on its own. Run the ring overflow again and check straight away.

### 2. Produce the etcd-layer error

Compact etcd past `$RV` by hand. Then ask for `$RV` exactly, with a request that must go to etcd:

```sh
REV=$(E endpoint status -w json | jq '.[0].Status.header.revision')
E compact $REV
curl -s "localhost:8001/api/v1/namespaces/ring/configmaps?resourceVersion=$RV&resourceVersionMatch=Exact" \
  > /tmp/etcd-410.json
jq . /tmp/etcd-410.json
```

Before you run it, work out from [module 3.5's reading](../../phases/03-api-machinery.md#m3-5) why this request reaches etcd. Write down how you knew.

:white_check_mark: **Expect:** a `Status` with `code: 410`, `reason: Expired` and the message `The resourceVersion for the provided list is too old.`

**Why:** an `Exact` list is served from a cache snapshot only if the cache still has one at or below that version. `$RV` was already evicted in step 1, so the request falls through to etcd, and etcd answers "compacted".

:warning: **A manual `etcdctl compact` does not update `compact_rev_key`.** The apiserver doesn't know about it. Its next 5-minute compaction may log a harmless "compacted" error.

### 3. Find both call sites in the source

Read `storage/etcd3/errors.go` for `interpretListError` and `interpretWatchError`. Find where `store.go` and `watcher.go` call them. Then read `storage/cacher/watch_cache.go` for where the cache builds its own `too old resource version` error.

:white_check_mark: **Expect:** two different files, two different messages, and the same status code and reason in both.

### 4. Compare the two bodies

The cache error arrived inside a watch event. The etcd error arrived as the response body. Compare the `Status` objects:

```sh
diff <(jq -S .object /tmp/cache-410.json) <(jq -S . /tmp/etcd-410.json)
```

:white_check_mark: **Expect:** `code`, `reason`, `kind` and `apiVersion` match. Only `message` differs. Neither message names the component that produced it.

### 5. Tell them apart from the server side

```sh
kubectl get --raw /metrics | grep -E '^etcd_request_errors_total|^apiserver_watch_cache_events_(dispatched|received)_total' | grep configmaps
```

:white_check_mark: **Expect:** `etcd_request_errors_total{operation="list",...resource="configmaps"}` went up after step 2. Step 1 didn't move it.

**Why:** only the etcd path counts as a failed etcd request. That's how an operator tells the two apart. A client can't, and doesn't need to.

## Takeaway

> Both errors mean "start over from a fresh list". The diagnosis lives on the server, and the client is expected to do the same thing either way.

Every informer in Kubernetes is written to that contract. That's why [Phase 4](../../phases/04-controllers.md) can treat both as "re-list" without working out which happened.

## Write down

- [ ] The sentence [the module's write-down](../../phases/03-api-machinery.md#m3-5) asks for: the ring-buffer origin with its `watch_cache.go` citation, tied to etcd compaction (`errors.go`), naming which component raises each.
- [ ] Both messages, word for word.
- [ ] The metric that tells them apart on the server.
- [ ] Add the pair to [the running list of look-alike failures](04-mis-sign-a-client-cert.md). It's the first entry where both sides are *correct* behaviour.

??? question "Check yourself"
    A client sees `410 Expired` on a watch. Which two things could have happened, and what should it do in each case?

    ??? success "Answer"
        Either the watch cache no longer holds that version, or etcd has compacted it. In both cases the client should re-list and start a new watch from the list's resource version.

## Clean up

Stop the proxy (`kill %1`). Run `kubectl delete ns ring churn` if they still exist. The compaction in step 2 can't be undone and is now part of this cluster's history. Nothing later in the phase needs old revisions.

**Keep `pair` running.**
