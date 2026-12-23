<a id="the-chain-four-layers-up"></a>
# One compaction, four layers, and the relist at the top

!!! abstract "At a glance"
    **You will build:** the causal chain **etcd compaction → watcher eviction (`ErrCompacted`) → apiserver `410 Gone` → client-go relist**, with a `file:line` or a documented error string at each arrow, in a form you can state from memory. **[Gate condition 1](../../phases/02-etcd.md#gate) is this chain recited without notes.** The phase doesn't end until you can.

    **Before you start:** you have done [lab 17](17-synced-unsynced-victim.md), which gives the first arrow, and [lab 18](18-compact-under-a-live-watcher.md), which gives the second. No topology is needed: this is written work. If `etcd-only` is still up from lab 18, leave it up.

## Why this matters

Two later phases use this chain as a building block and neither teaches it again. It sits at the end of [module 2.3](../../phases/02-etcd.md#m2-3), not at the end of the phase, because the two arrows you *can* show are fresh now.

The last two arrows **can't be observed in this phase**. There is no Kubernetes on [`etcd-only`](../../strands/lab-topologies.md#etcd-only), and there won't be. You establish them from source, and from the `410` you met in [P1](../01/06-resourceversion-moves.md).

## Steps

### 1. Write arrow 1: compaction → eviction

Write one sentence on what compaction removes, and one on why a watcher that is behind can't be served without it. Add the `file:line` from [lab 18's](18-compact-under-a-live-watcher.md) step 8.

:white_check_mark: **Expect:** compaction removes every revision below the compaction point. A behind watcher needs events from those revisions, so the next `syncWatchers` pass cancels it. The site is `chooseAll` in `server/storage/mvcc/watcher_group.go`, which sends a response carrying `CompactRevision`, called from `syncWatchers` in `watchable_store.go`.

### 2. Write arrow 2: eviction → what the etcd client sees

Write the exact error text you captured in lab 18, and say what happens to the stream.

:white_check_mark: **Expect:** `etcdserver: mvcc: required revision has been compacted`, built by the client from `CompactRevision` in `WatchResponse.Err()`. The stream **ends**. It doesn't degrade or skip ahead.

### 3. Establish arrow 3: `ErrCompacted` → `410 Gone`

You have no apiserver here, so this is a citation, not a measurement. Search the Kubernetes tree if you have it:

```sh
(cd ~/src/kubernetes && git grep -n 'ErrCompacted' -- staging/src/k8s.io/apiserver/pkg/storage/etcd3/)
```

Name the HTTP status, the `Reason` on the `Status` object, and the message text. **Mark this arrow as cited-not-observed in your write-up.** [P3](../../phases/03-api-machinery.md) opens the apiserver's storage layer, and that is where you replace the citation with a trace.

:white_check_mark: **Expect:** `etcd3/errors.go` turns `ErrCompacted` on a watch into `NewResourceExpired("The resourceVersion for the provided watch is too old.")`. That is HTTP `410`, `Reason: Expired`. The client gets it as an `ERROR` event on the watch stream, carrying that `Status`.

### 4. Establish arrow 4: `410` → relist

What does a client-go reflector do when its watch returns that status? Name the two calls it makes, in order, and say what happens to the informer's cache in between. [P4](../../phases/04-controllers.md) builds this from the other side.

```sh
(cd ~/src/kubernetes && git grep -n -A 6 'func isExpiredError' -- staging/src/k8s.io/client-go/tools/cache/reflector.go)
```

:white_check_mark: **Expect:**

- `isExpiredError` is true for `IsResourceExpired` or `IsGone`. The reflector stops the watch and goes back to the top of its loop.
- It **LISTs** again, then **WATCHes** from the list's `resourceVersion`.
- In between, the informer's store is **replaced** with the list result. Handlers see adds, updates and deletes worked out from the difference.

Newer client-go versions can use a streaming watch-list instead of a plain LIST. The effect is the same: a full fresh read before watching resumes.

### 5. Find where the chain isn't a straight line

A chain you can only recite forwards isn't a model yet. Answer two questions:

- The apiserver doesn't pass every watch straight through to etcd. What sits in between? Can it serve a request etcd would refuse?
- Not every `410` a client sees comes from a compaction. Name one other cause.

:white_check_mark: **Expect:**

- The **watch cache** (the `cacher`). It keeps a window of recent events in memory, so it can serve a watch from a revision etcd has already compacted, as long as the revision is still in its window.
- The watch cache's own window. When a requested `resourceVersion` is older than the window, it answers `410` with `too old resource version: X (Y)`. That's the `410` you most likely saw in [P1](../01/06-resourceversion-moves.md), and etcd compaction had nothing to do with it.

**Why:** most people miss the first answer, and it is the reason [P3](../../phases/03-api-machinery.md) is a separate phase.

### 6. Recite it

Close the notes. Say the four arrows out loud, then check. Repeat until it comes out whole.

:white_check_mark: **Expect:** four arrows and about six sentences.

**Why:** this is the only lab in the curriculum whose success condition is recall. The compression is the value. Written long, it's a paragraph anyone could produce. Written short, it makes an unexplained controller resync at 3am readable straight away: *someone compacted, or something was slow enough to fall behind.*

## Takeaway

> Compaction removes history, the behind watcher is cancelled, the apiserver says `410 Gone`, and the reflector relists. Every arrow is a refusal to skip events silently.

## Write down

- [ ] The chain in your journal. The two shown arrows carry their `file:line`. The two cited arrows are marked as cited.
- [ ] The one-line operational form: *what an operator sees when this happens on a real cluster, and which metric would have warned them.*

??? question "Check yourself"
    A controller relists every few minutes. Etcd compaction runs every 5 minutes. Is compaction the cause?

    ??? success "Answer"
        Not necessarily. Compaction only hurts a watcher that is behind the compaction point, and the apiserver's watch cache usually stands between them. Check whether the `410` message is the etcd one (`The resourceVersion for the provided watch is too old.`) or the watch cache one (`too old resource version`), and check whether the watcher was slow.

## Clean up

Nothing was created. If the topology is still up from [lab 18](18-compact-under-a-live-watcher.md), **it stays up**. [Module 2.4](../../phases/02-etcd.md#m2-4) starts on the same cluster and wants the `/sync/` keys still in it.
