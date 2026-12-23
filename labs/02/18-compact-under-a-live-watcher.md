<a id="compact-under-a-live-watcher"></a>
# Delete the history a watcher is still standing in

!!! abstract "At a glance"
    **You will learn:** compacting past the revision a watcher still needs **cancels that watcher with `ErrCompacted`**. A watcher that is caught up isn't touched by the same compaction. The error has the same name as [lab 6's](06-ten-writes-and-a-compaction.md) failed `--rev` read, but it's a different event. Telling them apart is [the ticket that splits this module](../../phases/02-etcd.md#m2-3).

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up, and you know [lab 17's](17-synced-unsynced-victim.md) three sets. Make the prediction first: of the two watchers you're about to open, which one dies, and why? Answer in terms of which set each one is in.

## Why this matters

A watcher that is behind still needs history the server hasn't sent yet. Compaction deletes history. When the two collide, etcd can't skip the missing events, so it ends the watch. This is the first arrow of the chain in [lab 19](19-the-chain-four-layers-up.md), and the reason the Kubernetes reaction is a full relist.

A watcher can't be "behind" by replaying history alone. etcd replays 1000 revisions per watcher every 100ms, so any history you can type fast enough to create is caught up before you can type `compact`. Instead, you freeze one watcher's client, as in [lab 17's](17-synced-unsynced-victim.md) step 6, so that it falls behind and stays there.

## Setup

Record a starting revision:

```sh
etcdctl put /evict/anchor 0
A=$(etcdctl get /evict/anchor -w json | python3 -c 'import sys,json; print(json.load(sys.stdin)["header"]["revision"])')
echo "anchor=$A"
```

## Steps

### 1. Open a live watcher

In terminal 2:

```sh
etcdctl watch --prefix /evict/                 # terminal 2: current
```

:white_check_mark: **Expect:** the watch opens and prints nothing yet.

### 2. Open a second watcher and freeze it

In terminal 1, start a watch in the background, pinned to `.160`, then stop its process so it can't read:

```sh
etcdctl --endpoints=http://10.10.10.160:2379 watch --prefix /evict/ -w json > /tmp/behind.out 2>&1 &
sleep 1
kill -STOP %1                       # terminal 1: alive, not reading
```

:white_check_mark: **Expect:** `[1]+ Stopped` after the `kill`.

### 3. Write until the frozen watcher falls behind

Use 1KB values, so its buffers fill quickly:

```sh
V=$(head -c 1024 /dev/zero | tr '\0' x)
for i in $(seq 1 2000); do etcdctl put /evict/k "$V$i" > /dev/null; done
curl -s http://10.10.10.160:2379/metrics | grep -E '^etcd_debugging_mvcc_slow_watcher_total'
N=$(etcdctl endpoint status -w json | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["Status"]["header"]["revision"])')
echo "anchor=$A now=$N"
```

:white_check_mark: **Expect:**

- Terminal 2 scrolls through every write as it happens.
- `etcd_debugging_mvcc_slow_watcher_total 1` on `.160`. The frozen watcher is a victim, still waiting for events from about two thousand revisions ago.

### 4. Compact past the frozen watcher

In a third terminal (or terminal 1):

```sh
etcdctl compact $((N - 10))
```

:white_check_mark: **Expect:** `compacted revision <N-10>`. Terminal 2 keeps running and doesn't notice.

**Why:** the live watcher needs no history. It is fed from the write path as writes happen, and compaction only removes the past.

### 5. Let the frozen watcher go

```sh
kill -CONT %1; wait %1; echo "exit=$?"
grep -v '"Events":\[{' /tmp/behind.out | tail -n 3
```

:white_check_mark: **Expect:**

- `exit=5`.
- `watch was canceled (etcdserver: mvcc: required revision has been compacted)`.
- A JSON response with `"CompactRevision":<N-10>` and `"Canceled":true`.
- `Error: watch is canceled by the server`.

Capture the exact text, character for character.

**Why:** the watcher first receives the events that were already buffered. Then it moves from victim to `unsynced`, and the next `syncWatchers` pass finds its next revision below the compaction. `chooseAll` in `watcher_group.go` sends it a response carrying `CompactRevision` instead of events and removes it. The server can't skip the missing events: a client that silently misses events is worse than one told to start over.

### 6. Try to open a watch from the compacted revision

```sh
etcdctl watch --prefix /evict/ --rev=$A
```

:white_check_mark: **Expect:** the same two lines, `watch was canceled (etcdserver: mvcc: required revision has been compacted)` and `Error: watch is canceled by the server`, at once.

**Why:** inside etcd this is the same path. The server accepts the new watch, puts it in `unsynced` because its start revision is in the past, and the next sync pass cancels it. The difference is for the client: one watch had been delivering events and was cut off, the other never got any.

### 7. Find the boundary

Find the lowest revision that still opens a watch, and compare it with the revision you compacted to:

```sh
for r in $((N-12)) $((N-11)) $((N-10)) $((N-9)); do
  echo -n "$r: "; timeout 2 etcdctl watch --prefix /evict/ --rev=$r 2>&1 | head -1
done
```

:white_check_mark: **Expect:** `N-12` and `N-11` print `watch was canceled (...)`. `N-10` and `N-9` print `PUT`.

**Why:** the boundary is the compaction revision itself, the same as [lab 6's](06-ten-writes-and-a-compaction.md) finding for `--rev` reads. One mechanism, two surfaces.

### 8. Cite the site

On `forge`:

```sh
(cd ~/src/etcd && git grep -n 'CompactRevision' -- server/storage/mvcc/watcher_group.go server/etcdserver/api/v3rpc/watch.go)
(cd ~/src/etcd && git grep -n 'ErrCompacted' -- client/v3/watch.go server/storage/mvcc/kvstore_txn.go)
```

:white_check_mark: **Expect:**

- `watcher_group.go`, in `chooseAll`: the response with `CompactRevision: compactRev`.
- `v3rpc/watch.go`: `canceled := wresp.CompactRevision != 0`.
- `client/v3/watch.go`, in `WatchResponse.Err()`: a non-zero `CompactRevision` becomes `ErrCompacted`. The watcher eviction carries no error value on the server. The client builds the error from the revision.
- `kvstore_txn.go`: the `ErrCompacted` that [lab 6's](06-ten-writes-and-a-compaction.md) historical read returned.

## Takeaway

> A watch that has lost its history can't be repaired. It can only be replaced by a fresh full read and a fresh watch.

That is why the Kubernetes translation is a *relist*, not a warning. [Lab 19](19-the-chain-four-layers-up.md) writes the sentence out across four layers.

## Write down

- [ ] The exact error text from step 5.
- [ ] One sentence that separates *the watcher eviction* from *the failed historical read*. Both say `required revision has been compacted`. Two callers, two consequences, one error string.

## Clean up

Stop the watch in terminal 2, then:

```sh
rm -f /tmp/behind.out
etcdctl del --prefix /evict/
```

The topology stays up for the next lab.
