<a id="the-capstone-writeup"></a>
# The capstone — one sitting, two artifacts, four citations

!!! abstract "At a glance"
    **You will build:** [the phase's capstone](../../phases/02-etcd.md#capstone). It is a defrag curve and a quorum-loss recovery, done in one sitting against a cluster you have not prepared, and written up with four `file:line` citations that survive checking.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up, with three healthy members and agreeing `hashkv`. This lab rests on everything, and most of all on [lab 20](20-compaction-frees-no-disk.md) and [lab 21](21-defrag-frees-disk-and-blocks.md) for the curve, [lab 27](27-lose-quorum.md) and [lab 28](28-restore-from-snapshot.md) for the recovery, and [lab 19](19-the-chain-four-layers-up.md) for [gate condition 1](../../phases/02-etcd.md#gate).

    **The rule:** no reading the previous lab files. Notes you wrote are allowed. If you cannot get through the restore without opening [lab 28](28-restore-from-snapshot.md), that is the finding, and the answer is to run lab 28 again, not to look.

## Why this matters

**[Gate condition 2](../../phases/02-etcd.md#gate) is these citations resolving in the live tree.** A cluster that came back, with a write-up whose paths do not resolve, is a fail. Gate condition 1 is recited, not written. This is the last thing the cluster does.

## Steps

### Part 1: the defrag curve

#### 1. Churn the store

Churn with write-delete traffic until `dbSize` has moved by a factor you can plot. Record `dbSize`, `dbSizeInUse` and the file size at three or four points during the churn, not only at the end.

:white_check_mark: **Expect:** `dbSize` and the file size climb together. `dbSizeInUse` climbs more slowly.

**Why:** a curve needs more than two points to have a shape.

#### 2. Compact

Compact to the current revision, then record all three numbers again.

:white_check_mark: **Expect:** `dbSizeInUse` falls. `dbSize` and the file size do not.

#### 3. Defrag, one member at a time

Defrag each member on its own, and time each one. Record all three numbers again.

:white_check_mark: **Expect:** `dbSize` and the file size fall to about `dbSizeInUse`. Each defrag takes measurable time, during which that member serves nothing.

#### 4. Tabulate or plot it

**The claim you are defending is the shape.** One number falls at step 2 and another falls at step 3, and they are not the same number.

:white_check_mark: **Expect:** a table or plot with at least six points and the two drops marked.

### Part 2: the quorum-loss recovery

#### 5. Snapshot, and note the revision

:white_check_mark: **Expect:** a snapshot file, and its revision written down. `etcdutl snapshot status` agrees with the revision.

#### 6. Write a countable amount of data after the snapshot

:white_check_mark: **Expect:** a known number of keys under one prefix, all written after the snapshot's revision.

#### 7. Stop two members, and show what the survivor can do

Stop two guests with `qm stop`. Show, with commands and their output and not with assertion, that the survivor cannot write and cannot serve a linearizable read, and *can* serve a stale one.

:white_check_mark: **Expect:** a failed `put`, a failed linearizable `get`, and a serializable `get` that answers, all pasted with their output.

#### 8. Restore all three

Restore all three from the snapshot with a new token, fix the units, bring the members back, and verify membership and hashes.

:white_check_mark: **Expect:** three members with new IDs, one leader, and matching `hashkv`.

#### 9. Count what the restore discarded

:white_check_mark: **Expect:** a number. It is the count from step 6, and the keys are gone with no error anywhere.

### Part 3: the write-up

#### 10. Four citations

Each one is a `file:line` in the tree at the sha you recorded in [lab 1](01-two-blobless-clones.md):

- the batched-delete loop in `server/storage/mvcc/kvstore_compaction.go` that frees revisions without freeing disk;
- where `defrag()` runs in `server/storage/backend/backend.go`, and why it must block;
- where a watcher behind the compacted revision is cancelled: `syncWatchers` in `server/storage/mvcc/watchable_store.go`, which calls `chooseAll` in `watcher_group.go` and sends a response with `CompactRevision` set. The client turns that into `ErrCompacted`, which is defined in `kvstore.go`;
- the revision type in `server/storage/mvcc/revision.go`: `Revision{Main, Sub}` in 3.6, `revision{main, sub}` in 3.5.

:white_check_mark: **Expect:** four `file:line` entries, each with a one-line reason.

**Why:** `ErrCompacted` does not appear in `watchable_store.go`. Older notes, including [the phase file](../../phases/02-etcd.md#capstone), point there. Find where the watcher is actually cancelled, and cite that.

#### 11. Check your own citations

Before you accept them, run the command that proves each one, and paste the output:

```sh
cd ~/src/etcd && git rev-parse HEAD
sed -n '<line>p' server/storage/mvcc/kvstore_compaction.go
```

:white_check_mark: **Expect:** the sha once at the top of the write-up, and for each citation a line of source that says what you claim.

**Why:** line numbers move. A `file:line` without the sha it is true at cannot be checked. State the sha once, and every citation inherits it.

#### 12. Write the recovery procedure for someone else

Write it so **another person could follow it**. That is a different document from the one you followed. Use ordered steps, each with the reason it is in that position, and name the two failure modes that come from doing it out of order.

:white_check_mark: **Expect:** a procedure with ordered steps, a reason per step, and two named failure modes.

## Takeaway

> Part 1 takes an hour. Part 2 takes longer than you plan for: the per-member restore steps are where the time goes, and something will be wrong with a unit file.

That is the realistic shape, and it is worth measuring. **Note the wall-clock time of the recovery next to the store size.** A recovery plan without a duration is not a plan.

The two places this most often fails on a first attempt:

- The write-up claims absolute byte counts as if they meant something. [The capstone calls that the failure mode](../../phases/02-etcd.md#capstone) on a 35 W i5 with a contended disk. The only guard is to write *shape*, not *magnitude*.
- A citation is copied from a note taken three weeks ago against a tree that has since moved under `git pull`. Step 11 is the guard.

## Write down

- [ ] The whole thing, in `journal/02-etcd.md`.
- [ ] Then close it, and recite [the four-arrow chain](19-the-chain-four-layers-up.md) from memory. That is [gate condition 1](../../phases/02-etcd.md#gate). It is not written anywhere in the capstone, and it is the one the next two phases depend on.

## Clean up

**The topology goes.** This is the end of the phase, and nothing carries over: [`just tofu labs destroy`](../../strands/lab-topologies.md#teardown), all three guests.

Before you do, check that the two things that outlive the cluster are safe:

- the write-up is in `journal/`;
- the two clones from [lab 1](01-two-blobless-clones.md) are on [`forge`](../../strands/lab-topologies.md#build-guest), which is not part of any topology and survives the destroy.

[P3](../../phases/03-api-machinery.md) opens the apiserver's storage layer onto both.

??? info "Resource notes"
    Nothing new. The churn in part 1 is bounded by the guests' 10G disks, and by the fact that you are about to destroy them.
