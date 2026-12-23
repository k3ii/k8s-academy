<a id="ten-writes-and-a-compaction"></a>
# Predict which historical reads survive a compaction

!!! abstract "At a glance"
    **You will learn:** given a key written ten times and a compaction at revision *C*, to say **before running anything** which `get --rev=k` calls still return a value and which fail as compacted. You derive the answer from the generations structure in `key_index.go`, not by trying it.

    **Before you start:** the cluster from [lab 5](05-three-members-by-hand.md) on [`etcd-only`](../../strands/lab-topologies.md#etcd-only). Answer [module 2.1's](../../phases/02-etcd.md#m2-1) `key_index.go` reading question in writing first: what a *generation* contains, and what `compact(rev)` removes versus leaves behind. A prediction made after you see the output is worthless.

## Why this matters

**[Gate condition 3](../../phases/02-etcd.md#gate) is this lab.** Compaction is what makes old revisions unreadable, and every watch and every `resourceVersion` in later phases runs into it. If you can predict exactly which reads survive, you understand the index. If you only observe it, you don't.

## Setup

### 1. Write one key ten times

```sh
etcdctl put /gen/pred 0
for i in $(seq 1 9); do etcdctl put /gen/pred $i; done
etcdctl get /gen/pred -w json | python3 -m json.tool
```

:white_check_mark: **Expect:** `"version": 10`. Record the `mod_revision` and the `header.revision`.

**Why:** on this idle cluster the two numbers are equal. The revision counter moves only when the key space changes, and nothing else is writing. On a busy cluster they'd differ by every write to every other key in between.

Your ten writes landed at consecutive revisions. Call them `R0 … R9`, where `R9` is that `mod_revision`.

## Steps

### 1. Predict, on paper

Choose `C = R5`. For each of `R0`, `R4`, `R5`, `R6`, `R9` and `C-1`, write down whether `get /gen/pred --rev=<that>` will return a value, return an error, or return a *different* value than it would have before compaction.

:white_check_mark: **Expect:** six answers, committed before step 3.

### 2. Confirm the reads work now

Do this before compacting, so a later failure is unambiguous:

```sh
for r in R0 R4 R5 R6 R9; do echo "== $r"; etcdctl get /gen/pred --rev=$r; done
```

Substitute the real numbers for `R0` and the rest.

:white_check_mark: **Expect:** every read returns `/gen/pred` with the value written at that revision.

### 3. Compact at `C`

```sh
etcdctl compact R5
```

:white_check_mark: **Expect:** `compacted revision <R5>`.

### 4. Run the reads again

Run the same loop, plus `--rev=$((R5-1))`.

:white_check_mark: **Expect:**

- Reads at or above `C` succeed, with the same values as before.
- Reads below `C` fail with `etcdserver: mvcc: required revision has been compacted`.

**Why:** `--rev=C` itself survives. Compaction keeps the *latest* revision of each live key at or below `C`. That is what keeps the store readable after a compaction, and it is why `compact(rev)` in `key_index.go` removes a prefix of a generation, not the generation.

### 5. Compact past a delete

This case separates a correct model from a lucky one. Write a second key three times, delete it, then write it twice more:

```sh
etcdctl put /gen/tomb a; etcdctl put /gen/tomb b; etcdctl put /gen/tomb c
etcdctl del /gen/tomb
etcdctl put /gen/tomb d; etcdctl put /gen/tomb e
```

Predict first. After compacting at a revision *above* the delete (say the revision of `d`):

- How many generations does this keyIndex have left?
- What does a `--rev` read at a revision inside the first generation return: an error, an empty result, or `c`?

Then compact and check:

```sh
etcdctl compact <revision of d>
etcdctl get /gen/tomb --rev=<revision of c>
```

:white_check_mark: **Expect:**

- One generation is left, `{d, e}`. The first generation, closed by the delete's tombstone, is gone.
- The read returns the same compaction error as step 4. Not `c`, and not an empty result.

**Why:** two mechanisms, and you should name both. Any read below the compacted revision is refused by the store before it consults the index (`rangeKeys` in `kvstore_txn.go`). And inside the index, `compact` drops every generation whose tombstone is below the compaction revision. Compacting *exactly at* the delete's revision would keep the tombstone instead.

## Takeaway

> Compaction keeps the newest revision of each key at or below *C*, drops everything older, and drops whole generations that a delete closed before *C*.

## Write down

- [ ] Your six predictions from step 1 against the six results, marked right or wrong.
- [ ] The generations of `/gen/pred` and `/gen/tomb` before and after compaction. That pair is [the checklist's](../../phases/02-etcd.md#checklist) *ten-write key's generations* item.
- [ ] **The wrong predictions are the valuable half.** For each, note which sentence of `key_index.go` you misread.

??? question "Check yourself"
    After step 4, you run `etcdctl get /gen/pred --rev=R5`. Which value comes back, and why is it still there?

    ??? success "Answer"
        `5`, the value written at `R5`. It is the latest revision of a live key at or below the compaction revision, so compaction keeps it.

## Clean up

```sh
etcdctl del --prefix /gen/
```

The deletion doesn't shrink anything. It adds revisions. **The topology stays.**
