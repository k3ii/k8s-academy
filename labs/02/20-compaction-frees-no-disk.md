<a id="compaction-frees-no-disk"></a>
# Compaction moves one number and not the other

!!! abstract "At a glance"
    **You will learn:** compaction removes revisions but returns **no bytes to the filesystem**. The `db` file does not shrink. etcd reports this honestly, in two separate fields, and the gap between them is the whole story. This is the first half of [objective 6](../../phases/02-etcd.md#objectives) and of [the capstone's](../../phases/02-etcd.md#capstone) measurement.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up, ideally still carrying the `/sync/` keys [lab 17](17-synced-unsynced-victim.md) told you to keep. Answer [module 2.4's](../../phases/02-etcd.md#m2-4) `kvstore_compaction.go` question first: compaction is a **batched bbolt delete loop**, so why does deleting revisions free logical space but return no disk? This lab is the proof, and it should not surprise you.

    **Keep it running:** leave the inflated `db` exactly as it is. [Lab 21](21-defrag-frees-disk-and-blocks.md) needs it.

## Why this matters

"We compacted and the disk is still full" is one of the most common etcd support threads there is, and it is not a bug in any layer. Compaction is a logical operation on a B+tree. The file is only the container the tree lives in. This lab and [lab 21](21-defrag-frees-disk-and-blocks.md) separate the two numbers for good.

## Setup

### 1. Churn the store

Write-delete churn is the pattern that causes the problem in the field: the key count stays flat and the revision count does not. Each `etcdctl txn` reads three sections from stdin (compares, success ops, failure ops), each ended by a blank line:

```sh
for round in $(seq 1 40); do
  for b in $(seq 0 24); do
    { echo; for i in $(seq 0 99); do echo "put /churn/$i r$round"; done; echo; echo; } | etcdctl txn > /dev/null
  done
  echo "round $round"
done
```

:white_check_mark: **Expect:** `round 1` to `round 40`, with no errors. That is 1000 transactions of 100 puts each, over only 100 keys.

:warning: **If** every txn prints `Error: EOF`, the input is missing the last blank line. Without it, the failure section never ends.

## Steps

### 1. Measure three numbers

`-w table` shows only one of the two sizes. `-w json` shows both:

```sh
etcdctl endpoint status --cluster -w table
etcdctl endpoint status --cluster -w json | python3 -m json.tool | grep -E 'dbSize|dbSizeInUse|revision'
ls -l /var/lib/etcd/member/snap/db
```

Record `dbSize`, `dbSizeInUse` and the file size on disk. Say now which of the three you expect to move when you compact.

:white_check_mark: **Expect:** `dbSize` matches the file size. `dbSizeInUse` is close to it.

### 2. Compact to the current revision

```sh
REV=$(etcdctl endpoint status -w json | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["Status"]["header"]["revision"])')
etcdctl compact $REV
```

:white_check_mark: **Expect:** `compacted revision <REV>`.

### 3. Measure again, on all three members

Run the three commands from step 1 again.

:white_check_mark: **Expect:**

- `dbSizeInUse` drops a lot.
- `dbSize` does not move.
- The file on disk does not move.
- The same is true on all three members, because compaction is replicated.

**Why:** `dbSize` is what the file costs you. `dbSizeInUse` is what the data inside it costs. The gap is free pages inside the file. bbolt reuses them for the next writes, and never hands them back to the filesystem on its own.

### 4. Prove the revisions are gone, not hidden

A read below the compaction point must now fail:

```sh
etcdctl get /churn/0 --rev=$((REV - 5000))
```

:white_check_mark: **Expect:** `etcdserver: mvcc: required revision has been compacted`.

### 5. Read the loop that did it

```sh
cd ~/src/etcd
git grep -n 'func (s \*store) scheduleCompaction' -A 30 -- server/storage/mvcc/kvstore_compaction.go
```

Answer from the code: what does it delete, in batches of what, and what does it **not** call?

:white_check_mark: **Expect:** a loop that ranges over the `key` bucket in batches of `CompactionBatchLimit` and calls `UnsafeDelete` on each revision not in the keep set. Nothing in it shrinks or rewrites the file.

**Why:** the absence is the point. Find the operation that would have returned space, and confirm it is not there.

### 6. Say where the freed space went

It is not gone, and it was not returned. Name the structure it is in now, and what will reuse it:

```sh
git grep -n 'freelist\|FreelistType' -- server/storage/backend/backend.go | head
```

:white_check_mark: **Expect:** the freed pages are on bbolt's **freelist**. The next writes reuse them before bbolt grows the file.

## Takeaway

> Compaction moves `dbSizeInUse`, not `dbSize`. It frees pages inside the file. Nothing in the compaction path resizes the file.

## Write down

- [ ] The three numbers, before and after.
- [ ] The one-sentence *why* from step 5, with the `kvstore_compaction.go` `file:line`. That citation is one of the four [the capstone](../../phases/02-etcd.md#capstone) requires.

## Clean up

**Nothing.** Leave the inflated `db` exactly as it is. [Lab 21](21-defrag-frees-disk-and-blocks.md) is the other half of this measurement and needs the gap you just made. The topology stays up.

??? info "Resource notes"
    **Read the shape, not the magnitude.** The churn is sized to move these numbers visibly on a 10G guest, not to resemble a real cluster. What you produce is a *direction* for each number: `dbSizeInUse` down, `dbSize` flat. Absolute bytes on this hardware mean nothing, and claiming them in the capstone is [the stated failure mode](../../phases/02-etcd.md#capstone).
