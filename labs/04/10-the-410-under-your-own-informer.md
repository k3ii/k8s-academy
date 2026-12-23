<a id="the-410-under-your-own-informer"></a>
# The third layer of a failure you have met twice

!!! abstract "At a glance"
    **You will learn:** how to make your own reflector receive `410 Gone`, find the line that handles it, and show what it does next. This completes a chain whose first two layers you already produced: [etcd's compaction](../../phases/02-etcd.md#m2-3) and [the apiserver's watch cache](../../phases/03-api-machinery.md#m3-5). This lab adds only the client's end, which is the one that has to survive.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, with [the probe](09-force-a-relist.md) on [`forge`](../../strands/lab-topologies.md#build-guest) and `busy` still in `academy-lab`. Don't re-derive the lower layers. The [`watchable_store.go` reading question](../../phases/02-etcd.md#m2-3) covers what compaction does to a slow watcher, and [module 3.5](../../phases/03-api-machinery.md#m3-5) covers the ring and its capacity.

## Why this matters

You've seen a watch lose its history twice: in etcd, then in the apiserver's watch cache. Both layers answer the same way, by telling the client to start over. This lab is the client starting over. The reflector can't replay what it missed, so it re-reads the world. That relist is [objective 3](../../phases/04-controllers.md#objectives) and [gate condition 3](../../phases/04-controllers.md#gate). After this lab it's assumed and never taught again.

## Setup

### 1. Let the probe log at verbosity 4

The reflector logs an expired watch at `V(4)`. At the default verbosity it logs nothing at all. Add klog's flags to the probe's `main`, before anything else runs:

```go
klog.InitFlags(nil)   // import "flag" and "k8s.io/klog/v2"
flag.Parse()
```

Then restart the probe with `-v=4` and note its PID.

:white_check_mark: **Expect:** the probe starts and prints `Listing and watching` and `Caches populated` lines, then the `POP` lines for the initial list.

:warning: **If the four-second sleep from [lab 8](08-deltas-are-per-key.md) is still in the `Pop` loop**, the 500-object relist below takes over half an hour to drain. Cut it to `10 * time.Millisecond` for this lab. [Lab 11](11-what-hassynced-actually-promises.md) puts it back.

## Steps

### 1. Find the handling before you cause it

On `forge`:

```sh
cd ~/src/kubernetes && git grep -n 'ErrResourceExpired\|IsResourceExpired\|isExpiredError\|too old resource version\|func (r \*Reflector) re.*ResourceVersion' \
  -- staging/src/k8s.io/client-go/tools/cache/reflector.go
```

Then answer one question from the source that the log won't tell you. **After the expiry, which `resourceVersion` does the next request ask for:** the last one the reflector held, `0`, or none at all? Read `relistResourceVersion` (and `rewatchResourceVersion`, used in watch-list mode). Say in one sentence what that choice costs and what it buys. The trade is between a stale answer served cheaply and a fresh one served expensively, and the reflector picks a side.

:white_check_mark: **Expect:**

- `isExpiredError` defined near the bottom, as `apierrors.IsResourceExpired(err) || apierrors.IsGone(err)`.
- Its uses: in the watch loop (log at `V(4)`, return, relist), and in the list paths (set `isLastSyncResourceVersionUnavailable` and retry).
- Your one-sentence answer, written down.

### 2. Freeze the probe

```sh
kill -STOP <probe-pid>
```

:white_check_mark: **Expect:** the probe's output stops. Its watch connection stays open, but nothing reads it.

### 3. Churn the resource it watches

Push the probe's position off the end of the ring. Start with 500 and go up if the thaw produces no expiry:

```sh
for i in $(seq 1 500); do
  kubectl -n academy-lab create configmap churn-$i --from-literal=n=$i >/dev/null
done
```

:white_check_mark: **Expect:** the loop finishes silently. `kubectl -n academy-lab get configmaps --no-headers | wc -l` shows about 502: the churn, `busy`, and `kube-root-ca.crt`.

**Why:** creates and deletes both count as events on the ring. Creates leave something behind you can count, so a run that failed to overflow can be told apart from a run that overflowed and recovered.

### 4. Thaw it and read the log

```sh
kill -CONT <probe-pid>
```

:white_check_mark: **Expect:**

- A `"Watch closed"` line naming the reflector and `type="*v1.ConfigMap"`, with `err="too old resource version: …"`.
- A new request for the full state. With client-go v0.35 this is a **streaming watch-list**: a `WATCH` with `sendInitialEvents=true`, not a `LIST`, because the `WatchListClient` feature is on by default from 1.35. Run the probe with `KUBE_FEATURE_WatchListClient=false` to see a classic `LIST` instead. Either way the result goes through `Replace`.
- A burst of `POP` lines with `Replaced` deltas, one per object that still exists.

**Why:** the controller doesn't crash and doesn't miss objects, but it can't say which changes it missed. **It re-derives the world instead of replaying the events.** That's the property [lab 5](05-stomp-it-back.md) showed at the reconcile layer, here at the cache layer.

:warning: **If 500 objects produce no expiry**, the ring grew. That growth is [module 3.5's](../../phases/03-api-machinery.md#m3-5) subject. Raise the churn, not the freeze time.

:warning: **If the log shows a closed connection instead of an expired resource version**, it's the wrong failure. The two look alike in a log and aren't the same; [lab 9](09-force-a-relist.md) produced the other one.

## Takeaway

> A `410` is not an error to the reflector. It's the instruction to throw away its position and read the whole world again.

## Write down

- [ ] [The checklist's](../../phases/04-controllers.md#checklist) 4.2 artifact: the `410`-to-relist path with the `reflector.go` `file:line`, tied back by name to the two layers below it.
- [ ] Your answer to step 1's question, and what the choice costs.

??? question "Check yourself"
    After a watch expires, which `resourceVersion` does the reflector's next request use?

    ??? success "Answer"
        The last one it held, `lastSyncResourceVersion`. A request at that version means "not older than this", so the watch cache can serve it cheaply, and it can never go back in time. Only if that request also fails as expired or too large does the reflector set `isLastSyncResourceVersionUnavailable` and ask for `""`: a consistent read of the newest state, which is the expensive one.

## Clean up

```sh
kubectl -n academy-lab delete configmap --all
```

Stop the probe. The topology stays up. [Lab 11](11-what-hassynced-actually-promises.md) restarts the probe against this clean namespace, which is the state it needs.

??? info "Resource notes"
    500 ConfigMaps is a few MB in etcd on a cluster with nothing else in it, and the clean-up deletes them. This is the phase's only deliberate churn.
