<a id="defrag-frees-disk-and-blocks"></a>
# Defrag returns the disk and stops the member while it does

!!! abstract "At a glance"
    **You will learn:** `defrag` rewrites the `db` file and **does** return bytes to the filesystem. It also **blocks the member it runs on** while it works. The operation that fixes the disk problem is an availability event, so running it on all three members at once is a self-inflicted outage.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up, with the `db` from [lab 20](20-compaction-frees-no-disk.md) still inflated. Answer [module 2.4's](../../phases/02-etcd.md#m2-4) `backend.go` question first: where does `Defrag()` run, and why must it block?

## Why this matters

[Lab 20](20-compaction-frees-no-disk.md) showed that compaction moves `dbSizeInUse` and leaves `dbSize` alone. Defrag is the operation that moves `dbSize`. Two operations, two numbers: conflating them is the misconception [module 2.4](../../phases/02-etcd.md#m2-4) exists to remove. This lab also shows the cost, which is the reason you never defrag the whole cluster in one go.

## Setup

### 1. Record the numbers and start two loops

```sh
etcdctl endpoint status --cluster -w json | python3 -m json.tool | grep -E 'dbSize|dbSizeInUse'
```

Start a reader against `.160`, the member you are about to defrag, and a writer against `.161`, which you are not:

```sh
# terminal A — against the member being defragged
while true; do
  S=$( { time etcdctl --endpoints=http://10.10.10.160:2379 get /churn/0 ; } 2>&1 | grep real )
  echo "160 $S"
done

# terminal B — against a member that is not
while true; do etcdctl --endpoints=http://10.10.10.161:2379 put /defrag/probe "$(date +%s%N)" > /dev/null \
  && echo "161 ok" || echo "161 FAIL"; sleep 0.2; done
```

:white_check_mark: **Expect:** `dbSize` well above `dbSizeInUse` on all three. Terminal A prints short `real` times, and terminal B prints `161 ok`.

## Steps

### 1. Defrag one member, and time it

```sh
time etcdctl --endpoints=http://10.10.10.160:2379 defrag
```

While it runs, watch both terminals. Note when `.160` stops answering and for how long, and whether `.161` ever misses a write.

:white_check_mark: **Expect:**

- `Finished defragmenting etcd member[http://10.10.10.160:2379]`.
- Terminal A stalls for the length of the defrag, then shows one long `real` time.
- Terminal B never fails.

**Why:** two members are a quorum, and the third is merely absent. The cluster is exactly as available as [lab 15](15-partition-one-member.md) showed a two-of-three cluster to be.

### 2. Measure afterwards

```sh
etcdctl endpoint status --cluster -w json | python3 -m json.tool | grep -E 'dbSize|dbSizeInUse'
ls -l /var/lib/etcd/member/snap/db
```

:white_check_mark: **Expect:** on `.160`, `dbSize` drops to near `dbSizeInUse`, and the file on disk drops with it. `.161` and `.162` are unchanged.

**Why:** defrag is **not replicated**. It is a local file operation, not a Raft entry, so each member needs it separately. Say why that follows from what the file is.

### 3. Defrag the other two, one at a time

Wait for each to finish before you start the next:

```sh
etcdctl --endpoints=http://10.10.10.161:2379 defrag
etcdctl --endpoints=http://10.10.10.162:2379 defrag
```

:white_check_mark: **Expect:** a `Finished defragmenting` line for each, and all three `dbSize` values now close to `dbSizeInUse`.

### 4. Find out what "blocks" means

Read the code and answer with `file:line`:

```sh
cd ~/src/etcd
git grep -n 'func (b \*backend) Defrag\|func (b \*backend) defrag' -A 40 -- server/storage/backend/backend.go
```

What locks does it take? What does it do to the existing bbolt handle? And the question that explains it all: **bbolt allows one writer at a time**. Given that, could any version of defrag avoid blocking?

:white_check_mark: **Expect:**

- `Defrag()` only calls `defrag()`, which does the work.
- It takes the batch-transaction lock, the backend's `mu`, and the read-transaction lock (`// block concurrent read requests while resetting tx`).
- It copies the live data into a temporary `db.tmp.*` file, then closes the old bbolt handle, swaps the new file in, and reopens it.

**Why:** with a single-writer B+tree there is no incremental version of this. Defrag is offline by construction, not by neglect.

### 5. Consider what you did not do

```sh
# do NOT run this
# etcdctl defrag --cluster
```

With three members and one defrag taking `T` seconds, say what `--cluster` does to availability. Read `etcdctl/ctlv3/command/defrag_command.go` before you answer.

:white_check_mark: **Expect:**

- `--cluster` takes every member from the member list and defrags them in a loop, one after another, with no pause or health check between them.
- Each call has the 5 s `--command-timeout`. If one member takes longer, the client gives up and moves to the next one, but the server keeps defragging. Now two members are blocked, and two of three blocked is no quorum.

**Why:** in step 3 *you* waited for each member to finish and serve again. That wait is what keeps two members up at all times.

## Takeaway

> Compaction moved `dbSizeInUse`. Defrag moved `dbSize`. Defrag works on one member at a time, and it blocks that member while it runs.

## Write down

- [ ] The four numbers (`dbSize` and `dbSizeInUse`, before and after) and how long `.160` was blocked.
- [ ] One sentence on why compaction did not move `dbSize`, and one on why defrag did. That is [the checklist's](../../phases/02-etcd.md#checklist) two-measurements item. With [lab 20](20-compaction-frees-no-disk.md) it is [the capstone's](../../phases/02-etcd.md#capstone) defrag curve.
- [ ] The `backend.go` `defrag()` `file:line`. The capstone requires it.

## Clean up

Stop both loops, then delete this lab's keys and the ones carried since [lab 17](17-synced-unsynced-victim.md). This is where `/sync/` is finally spent:

```sh
etcdctl del --prefix /defrag/
etcdctl del --prefix /churn/
etcdctl del --prefix /sync/
```

The topology stays up.

??? info "Resource notes"
    Defrag writes a second copy of the live data before it removes the first, so **the guest needs free space for both at once**. On a 10G disk with a `db` of a few hundred MB this is easy. Even a `db` at the default 2 GiB quota would fit. On a real cluster, this is the check to make before you start.

    Time the defrag on this hardware and note the number. A 35 W i5 with a contended disk is the slow end, so it is a useful upper bound, not a bad measurement.

    `etcdctl defrag` has a 5 s client timeout by default. On a large `db`, pass `--command-timeout=60s` or the client gives up while the server keeps going. For a member that is stopped, `etcdutl defrag --data-dir /var/lib/etcd` does the same rewrite offline.
