<a id="synced-unsynced-victim"></a>
# Three sets a watcher can be in, and how it moves between them

!!! abstract "At a glance"
    **You will learn:** a watcher is in the **synced** set, the **unsynced** set, or the **victim** list. You'll name what puts it in each, cite the `watchable_store.go` functions that move it, and drive a live member into producing a watcher in each state.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up, and `~/src/etcd` on [`forge`](../../strands/lab-topologies.md#build-guest) is at your cluster's tag. Answer [module 2.3's](../../phases/02-etcd.md#m2-3) `watcher_group.go`, `watcher.go` and `watchable_store.go` reading questions first. This is the ⭐ of the module. Read `syncWatchers` before you run anything: this lab demonstrates a path you should already be able to draw.

    **Keep it running:** this lab leaves 20,000 keys under `/sync/` for [lab 20](20-compaction-frees-no-disk.md).

## Why this matters

When a Kubernetes controller falls behind, etcd doesn't treat it the way it treats a caught-up one. It moves the watcher between sets, and each set is fed differently. Here you see the three sets through etcd's own gauges. [Lab 18](18-compact-under-a-live-watcher.md) then deletes the history a lagging watcher still needs, and [lab 19](19-the-chain-four-layers-up.md) follows the consequence up to a client-go relist.

## Steps

### 1. Cite the three sets and the functions that move a watcher

On `forge`:

```sh
cd ~/src/etcd
git grep -n 'synced\|unsynced\|victim' -- server/storage/mvcc/watchable_store.go | head -40
git grep -n -A 30 'func (s \*watchableStore) syncWatchers' -- server/storage/mvcc/watchable_store.go
```

Answer from the code, with `file:line`: what puts a new watcher in `unsynced` instead of `synced`? What does `syncWatchers` do on each pass, and how often does it run?

:white_check_mark: **Expect:**

- In `watch()`, a watcher is synced if its start revision is `0` or in the future. Otherwise it is unsynced.
- `syncWatchers` reads the history unsynced watchers need from the store and sends it, at most 1000 revisions per watcher per pass (`watchBatchMaxRevs` in `watcher_group.go`). A watcher that has caught up moves to `synced`.
- `syncWatchersLoop` runs it about every 100ms (`watchResyncPeriod`).

### 2. Find what the watcher group indexes

```sh
git grep -n -A 8 'type watcherGroup struct' -- server/storage/mvcc/watcher_group.go
git grep -n 'func (wg \*watcherGroup)' -- server/storage/mvcc/watcher_group.go
```

State the question it answers on every write: given one changed key, which watchers care? Then say why a map from key to watchers can't answer it alone.

:white_check_mark: **Expect:** two indexes. `keyWatchers` is a map for single-key watchers. `ranges` is an interval tree for range and prefix watchers.

**Why:** a prefix watch on `/sync/` covers keys that don't exist yet. A map can only look up exact keys. The interval tree answers "which ranges contain this key?" without scanning every watcher.

### 3. Watch the gauges

Point every watch in this lab at `.160`, so these gauges see it. With `ETCDCTL_ENDPOINTS` listing three members, a watch could land on any of them.

```sh
while true; do
  curl -s http://10.10.10.160:2379/metrics \
    | grep -E '^etcd_debugging_mvcc_(watcher_total|slow_watcher_total|pending_events_total|watch_stream_total)'
  echo; sleep 2
done
```

:white_check_mark: **Expect:** four gauges. `slow_watcher_total` counts unsynced watchers plus victims.

### 4. Make a synced watcher

```sh
etcdctl --endpoints=http://10.10.10.160:2379 watch --prefix /live/
```

:white_check_mark: **Expect:** `watcher_total` and `watch_stream_total` rise by one. `slow_watcher_total` doesn't move. Stop the watch.

### 5. Make an unsynced watcher

Give it history to catch up on. Record the revision first. The compaction in [lab 6](06-ten-writes-and-a-compaction.md) removed everything older, so `--rev=1` would be refused.

```sh
S=$(etcdctl endpoint status -w json | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["Status"]["header"]["revision"])')
for b in $(seq 0 199); do
  { echo; for i in $(seq 0 99); do echo "put /sync/$b/$i x"; done; echo; } | etcdctl txn > /dev/null
done
etcdctl --endpoints=http://10.10.10.160:2379 watch --prefix /sync/ --rev=$((S + 1))
```

Watch the gauges during the catch-up.

:white_check_mark: **Expect:** 20,000 `PUT` events scroll past. `slow_watcher_total` is `1` only briefly, and the 2-second poll may miss it.

**Why:** each `txn` is one revision, so the history is 200 revisions with 100 events each. One `syncWatchers` pass covers it. The watcher is in `unsynced` only until that pass, then moves to `synced`. Stop the watch.

### 6. Make a slow watcher

Open a watch whose reader never reads. The stream's flow-control window fills, and the server can't hand events over:

```sh
etcdctl --endpoints=http://10.10.10.160:2379 watch --prefix /slow/ > /tmp/slow.out &
sleep 1
kill -STOP %1                       # the client is alive and not reading
for i in $(seq 1 20000); do etcdctl put /slow/$i x > /dev/null; done
```

Watch `slow_watcher_total` and `pending_events_total`.

:white_check_mark: **Expect:** `slow_watcher_total` goes to `1` and stays there. `pending_events_total` climbs to roughly the stream's buffer (128 responses, one event each here) and then stops climbing.

**Why:** once the watch stream's buffer is full, `notify()` can't send, so it takes the watcher out of `synced` and puts it on the victim list with the event it couldn't deliver. A victim gets no new events, which is why `pending_events_total` stops growing. `syncVictimsLoop` keeps retrying the held batch.

### 7. Let it go

```sh
kill -CONT %1
```

:white_check_mark: **Expect:** `/tmp/slow.out` grows to all 20,000 events. `slow_watcher_total` returns to `0`.

**Why:** when the held batch finally goes through, the victim moves to `unsynced`, and `syncWatchers` walks it forward from the store until it is synced again. It recovers because its history still exists. [Lab 18](18-compact-under-a-live-watcher.md) deletes that history first.

## Takeaway

> A watcher doesn't choose its set. The server places it according to whether it is keeping up, and a watcher that falls behind is fed from the store by a periodic sweep instead of from the write path.

That sweep is why catching up is *slower per event* than being live. It's the opposite of most people's intuition, and the reason a client that reconnects during a storm can take a long time to get current.

## Write down

- [ ] The path *synced → victim → unsynced → `ErrCompacted`*, with the function at each arrow: `notify` (`watchable_store.go`), `moveVictims` (`watchable_store.go`), and `chooseAll` in `watcher_group.go`, called from `syncWatchers`. That is [the checklist's](../../phases/02-etcd.md#checklist) slow-watcher artifact and half of [gate condition 1](../../phases/02-etcd.md#gate). [Lab 19](19-the-chain-four-layers-up.md) supplies the other half.

??? question "Check yourself"
    Why does a victim stop adding to `pending_events_total`, even while 20,000 writes land on its prefix?

    ??? success "Answer"
        `notify()` only walks the `synced` group. A victim has been removed from it, so new writes don't reach it. Its missing events stay in the store, and `syncWatchers` reads them back once it moves to `unsynced`.

## Clean up

```sh
kill %1; rm -f /tmp/slow.out
etcdctl del --prefix /slow/
```

**Keep `/sync/`.** [Lab 20](20-compaction-frees-no-disk.md) wants those bytes. Don't compact yet. The topology stays up.

??? info "Resource notes"
    Step 5 writes 20,000 keys and step 6 writes 20,000 more on a 1024MB guest. That's fine for RAM. It inflates the `db` file, which is what [lab 20](20-compaction-frees-no-disk.md) needs.
