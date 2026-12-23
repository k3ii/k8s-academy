<a id="what-a-read-consults-first"></a>
# The index is in memory, and it is not free

!!! abstract "At a glance"
    **You will learn:** a read resolves a key to a revision in an **in-memory B-tree** before it touches bbolt. That tree is rebuilt from disk at every start. Its size tracks the number of keys and generations, not the number of bytes. And **deleting keys doesn't shrink it**: only a compaction past the deletes does.

    **Before you start:** the cluster on [`etcd-only`](../../strands/lab-topologies.md#etcd-only). Do the writing from `.160`, and the measuring on `.161` (any member works: each has its own index, and all three should agree). You need [lab 6's](06-ten-writes-and-a-compaction.md) generations, and [module 2.1's](../../phases/02-etcd.md#m2-1) `index.go` reading question: what does a read consult before it ever touches bbolt? Predict now whether `del` on 100,000 keys gives memory back, and why.

## Why this matters

etcd's memory isn't just "the data". Every key and every generation costs an entry in an in-memory index that is rebuilt at every start. That explains two things operators meet in real life: an etcd that churns keys without compaction keeps growing in memory, and a member with a big store is slow to come back. [Module 2.5](../../phases/02-etcd.md#m2-5) plans recoveries around the second one.

## Setup

### 1. Record a baseline

```sh
ssh zain@10.10.10.161 'ps -o rss=,etime= -C etcd; ls -l /var/lib/etcd/member/snap/db'
```

:white_check_mark: **Expect:** one RSS number in KB, the process's uptime, and the size of the `db` file.

## Steps

### 1. Write 100,000 small keys

One `put` per key is a Raft round trip and an `fsync`, and would take the afternoon. Batch them in transactions of 100, the way [lab 8](08-what-sub-is-for.md) showed. Each transaction needs a blank line for the empty compare block, then the puts, then two blank lines:

```sh
for b in $(seq 0 999); do
  { echo; for i in $(seq 0 99); do echo "put /bulk/$b/$i x"; done; echo; echo; } | etcdctl txn > /dev/null
done
etcdctl get --prefix /bulk/ --count-only -w fields | grep Count
```

:white_check_mark: **Expect:** after a few minutes, `"Count" : 100000`.

### 2. Measure again

On the same member, and on disk:

```sh
ssh zain@10.10.10.161 'ps -o rss= -C etcd; ls -l /var/lib/etcd/member/snap/db'
```

:white_check_mark: **Expect:** RSS has risen, and so has the `db` file.

### 3. Restart that member and time it

This is the key observation: the tree is not persisted. It is rebuilt.

```sh
ssh zain@10.10.10.161 'sudo systemctl restart etcd; journalctl -u etcd -n 40 --no-pager'
```

:white_check_mark: **Expect:** the restart takes visibly longer than the empty start in [lab 5](05-three-members-by-hand.md). The log shows the store being recovered from the `db` file, ending with a `kvstore restored` line that names the current revision.

**Why:** that extra time is the rebuild. Every key in the `key` bucket is read back into the in-memory index.

### 4. Delete everything, and measure a third time

Don't restart.

```sh
etcdctl del --prefix /bulk/
ssh zain@10.10.10.161 'ps -o rss= -C etcd'
```

:white_check_mark: **Expect:** `100000`, the count of deleted keys. RSS does **not** come back down.

**Why:** `del` writes a tombstone and closes a generation. The keyIndex stays in the tree, so a `--rev` read below the tombstone can still be answered.

### 5. Compact past the deletes, and measure a fourth time

Compaction drops a keyIndex only when its tombstone is *below* the compaction revision. Compacting exactly at the delete's revision keeps every tombstone, and so every keyIndex. So write one more key first, then compact at the current revision:

```sh
etcdctl put /bulk-done x
etcdctl compact "$(etcdctl endpoint status -w json | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["Status"]["header"]["revision"])')"
etcdctl del /bulk-done
ssh zain@10.10.10.161 'ps -o rss= -C etcd'
```

:white_check_mark: **Expect:** `compacted revision <N>`, and RSS drops. The drop may lag: see the confounds below.

!!! warning "Two confounds: read the shape, not the magnitude"
    Name both, rather than ignoring them.

    - bbolt is `mmap`ed, so part of the RSS you measured is file pages, not index. Bound it by comparing the RSS rise in step 2 with the growth of the `db` file.
    - Go's heap doesn't return freed memory to the OS promptly, so step 5's drop may lag. If RSS hasn't moved, wait and measure again, rather than concluding the compaction did nothing.

    The *direction* of each of the four measurements is the claim. The absolute numbers on a 1024MB guest are not.

### 6. Read the code behind steps 4 and 5

On `forge`:

```sh
(cd ~/src/etcd && git grep -n 'func (ti \*treeIndex) Revisions\|func (ti \*treeIndex) Compact' -- server/storage/mvcc/index.go)
(cd ~/src/etcd && git grep -n 'kvindex\.' -- server/storage/mvcc/kvstore_txn.go)
```

:white_check_mark: **Expect:**

- In `kvstore_txn.go`, `rangeKeys` asks `kvindex.Revisions` for the revisions first, then reads the values for those revisions from bbolt.
- `treeIndex.Compact` calls `compact` on each keyIndex, and deletes it from the tree only when it is empty.

## Takeaway

> A read consults the in-memory index first, then bbolt. Deleting a key leaves its index entry in place; only a compaction past the tombstone removes it.

An etcd whose keys churn constantly but is never compacted grows in memory, with nothing to show for it on disk.

## Write down

- [ ] The four RSS numbers, with what changed between each.
- [ ] One sentence naming what a range request consults first, and what it consults second. That sentence is the module's `index.go` answer.

??? question "Check yourself"
    You compact exactly at the revision of `del --prefix /bulk/`, with no write after it. How many keyIndex entries are left for `/bulk/`?

    ??? success "Answer"
        All 100,000. Each keeps its tombstone, because the tombstone is not below the compaction revision. The next compaction above it removes them.

## Clean up

The keys are already deleted and compacted. Confirm:

```sh
etcdctl get --prefix /bulk/ --keys-only | head
```

It should print nothing. **The topology stays.** The `db` file is still large, and [lab 20](20-compaction-frees-no-disk.md) is about exactly that.
