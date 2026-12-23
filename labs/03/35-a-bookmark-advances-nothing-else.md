<a id="a-bookmark-advances-nothing-else"></a>
# A watch event that carries no object change

!!! abstract "At a glance"
    **You will learn:** with `allowWatchBookmarks=true`, a watch on a quiet resource gets periodic `BOOKMARK` events. Their `resourceVersion` moves forward even though no object changed. A client that resumes from a bookmark survives churn that gives a `410` to a client resuming from its last real event.

    **Before you start:** [the ring overflow](33-overflow-the-ring.md). Bookmarks exist because of the failure you produced there. This lab tests the fix. It runs on [`pair`](../../strands/lab-topologies.md#pair), continued.

## Why this matters

A watch on a quiet namespace remembers the resource version of the last event it saw. On a busy cluster, that version can fall out of the watch cache while the watch has nothing to do. When the client reconnects, it gets a `410` and has to re-list. Bookmarks fix this by telling the client where "now" is, even when nothing it cares about changed. You'll see both behaviours side by side.

## Steps

### 1. Start two watches on the same quiet namespace

Open two terminals. Run one watch in each:

```sh
kubectl create ns quiet
kubectl get --raw "/api/v1/namespaces/quiet/configmaps?watch=true&allowWatchBookmarks=true" | jq -c '{t:.type, rv:.object.metadata.resourceVersion, n:.object.metadata.name}'
```

```sh
kubectl get --raw "/api/v1/namespaces/quiet/configmaps?watch=true" | jq -c '{t:.type, rv:.object.metadata.resourceVersion, n:.object.metadata.name}'
```

:white_check_mark: **Expect:** both print one `ADDED` event for `kube-root-ca.crt`. Every namespace gets that ConfigMap. After that, both go quiet.

### 2. Churn a different namespace

In a third terminal, run the churn loop from [the ring overflow](33-overflow-the-ring.md). It must write **ConfigMaps**, because the watch cache is per resource type. Don't touch `quiet`.

:white_check_mark: **Expect:** neither watch prints a new `ADDED`, `MODIFIED` or `DELETED` event.

### 3. Watch both streams for a few minutes

Leave the churn running for at least three minutes. Record the last `resourceVersion` each stream printed:

```sh
LAST_BOOKMARKED=<last rv from the first terminal>
LAST_PLAIN=<last rv from the second terminal>
```

:white_check_mark: **Expect:**

- The first stream prints a `BOOKMARK` about once a minute, each with a higher `rv` and no name.
- The second stream prints nothing after the first `ADDED`. `LAST_PLAIN` is still the `kube-root-ca.crt` version.

**Why:** a bookmark object carries only `kind`, `apiVersion` and `metadata.resourceVersion`. It says "you are up to date to here" and nothing else.

### 4. Resume each watch from its own last version

Stop both watches with Ctrl-C. Keep the churn running. Resume each one:

```sh
kubectl get --raw "/api/v1/namespaces/quiet/configmaps?watch=true&resourceVersion=$LAST_BOOKMARKED"
kubectl get --raw "/api/v1/namespaces/quiet/configmaps?watch=true&resourceVersion=$LAST_PLAIN"
```

:white_check_mark: **Expect:**

- The first resumes cleanly and waits for events.
- The second returns an `ERROR` event with `410` and `too old resource version`.

**Why:** both watches looked at the same objects. The only difference is that one was told where "now" was while it had nothing to do.

:warning: **If the bookmarked resume also gets `410`**, your churn is filling the cache faster than once a minute. Slow the loop, or resume within a few seconds of the last bookmark.

### 5. Find the bookmark timing in the source

Don't time it into a guess. Search `storage/cacher/` for where bookmarks are produced and what sets their timing. Look at `nextBookmarkTime` in `cache_watcher.go`, and the bookmark timer in `cacher.go`.

:white_check_mark: **Expect:**

- Each watcher gets a bookmark about once a minute (`defaultBookmarkFrequency`), counted from when *that* watcher started.
- One extra bookmark is sent about 2 seconds before the watch's timeout.
- The dispatcher checks for due bookmarks on a jittered one-second tick (`wait.Jitter(time.Second, 0.25)`).

**Why:** watchers start at different times, so their bookmarks spread out naturally. Without that spread, every watcher in a large cluster would get its bookmark at the same moment. The fix for a thundering herd would become a thundering herd.

## Takeaway

> A bookmark moves a client's position forward without sending any data. A client that keeps that position can resume after churn. A client that doesn't has to re-list.

## Write down

- [ ] The bookmark object's exact shape.
- [ ] The interval you found, with its `file:line`.
- [ ] One sentence on what a client must do to benefit. Bookmarks are opt-in for a reason: a client that doesn't expect them would treat an event with an empty object as a real change.

??? question "Check yourself"
    In 1.35, informers start a watch with `sendInitialEvents=true` instead of a separate list. How does the client know when the initial events have all arrived?

    ??? success "Answer"
        The server sends a `BOOKMARK` with the annotation `k8s.io/initial-events-end: "true"`. This is the WatchList feature, beta and on by default in 1.35. It reuses the same bookmark event type you saw here.

## Clean up

Stop the churn loop. Delete `quiet` and any churn namespace:

```sh
kubectl delete ns quiet
```

**Keep `pair` running.** [The consistent-read lab](36-cache-or-etcd.md) is next.
