<a id="where-the-fsync-sits"></a>
# The leader write path, with the `fsync` in the right place

!!! abstract "At a glance"
    **You will build:** the leader write path as an ordered list. It places the WAL `fsync` relative to *sending messages to peers* and *applying committed entries*, and cites the code in `server/etcdserver/raft.go`. You also measure that `fsync` on a running member, to show the list describes this cluster.

    **Before you start:** you have [lab 13's](13-the-ready-advance-contract.md) ordering. The reading is on [`forge`](../../strands/lab-topologies.md#build-guest) in `~/src/etcd`, checked out at the tag your cluster runs. The measurement is on [`etcd-only`](../../strands/lab-topologies.md#etcd-only).

## Why this matters

[Lab 13](13-the-ready-advance-contract.md) was the library's half of the contract. This is the server's half: the same contract, honoured by real code, with a disk under it. [Module 2.2's](../../phases/02-etcd.md#m2-2) `etcdserver/raft.go` reading question asks exactly this, and `write_workflow_leader.png` is the one-picture check on your answer. **Draw your own version before you open the picture.** The measurement then ties the code to the two disk histograms you'll read for the rest of the phase.

## Steps

### 1. Find the loop

On `forge`:

```sh
cd ~/src/etcd
git grep -n 'func (r \*raftNode) start' -- server/etcdserver/raft.go
```

Read the function top to bottom once, without stopping to look anything up.

:white_check_mark: **Expect:** a goroutine with a `select` over channels. The `case rd := <-r.Ready():` arm is the whole of this lab.

### 2. Cite each step of the arm

Inside that arm, find and cite by `file:line`:

- where committed entries are handed off to be applied;
- where messages go to peers (look for two places);
- where entries and hard state are handed to the WAL;
- where the `fsync` actually happens. It is **not** in this file, so follow the call:

    ```sh
    git grep -n 'func (w \*WAL) Save\|func (w \*WAL) sync' -- server/storage/wal/wal.go
    ```

:white_check_mark: **Expect:** this order in the arm:

1. `r.applyc <- ap` hands `rd.CommittedEntries` to the apply loop.
2. `if islead { r.transport.Send(...) }`: the **leader** sends to peers.
3. `r.storage.Save(rd.HardState, rd.Entries)` writes the WAL. Inside, `WAL.Save` calls `w.sync()` when `raft.MustSync(...)` says so. That is the `fsync`.
4. `r.raftStorage.Append(rd.Entries)`.
5. `if !islead { ... r.transport.Send(msgs) }`: a **follower** sends.
6. `r.Advance()`.

**Why:** the committed entries go to the apply loop at the top, before this round's `fsync`. They were already durable on a quorum in earlier rounds. The apply loop runs in parallel, and only a snapshot waits on `notifyc` for the disk write.

### 3. Explain why the leader sends first

Answer the question the code is arranged to answer: **is there a case where a member sends before it syncs?** State what the optimisation is, why it is safe for the leader, and why it isn't safe for a follower.

:white_check_mark: **Expect:** the leader sends its appends *before* its own WAL write, and the comment cites Raft thesis section 10.2.1. A follower sends only *after* `Save` returns.

**Why:** the leader's own copy counts towards the quorum only after it is durable. The library self-acknowledges the leader's entries after the write. So sending early never lets the leader count a copy it hasn't written. A follower's message is its acknowledgement. If it acknowledged before writing and then crashed, it would have lied to the leader about a promise the leader counted towards a quorum.

### 4. Measure the `fsync`

On a live member, take four numbers:

```sh
curl -s http://10.10.10.160:2379/metrics | grep -E '^etcd_disk_wal_fsync_duration_seconds_(sum|count)'
curl -s http://10.10.10.160:2379/metrics | grep -E '^etcd_disk_backend_commit_duration_seconds_(sum|count)'
```

Run a hundred writes, then take the four numbers again:

```sh
for i in $(seq 1 100); do etcdctl put /fsync/k "$i" > /dev/null; done
```

Compute the mean `fsync` over that window: the change in `_sum` divided by the change in `_count`.

:white_check_mark: **Expect:** a mean WAL `fsync` in milliseconds. Your number depends on the disk under the guest.

### 5. Tell the two histograms apart

Say which histogram is the Raft log write and which is the bbolt commit. Then, from the counts and not the durations, say **why the two `_count` changes aren't equal for a hundred puts.**

:white_check_mark: **Expect:** `wal_fsync` counted roughly one per put, and `backend_commit` counted far fewer.

**Why:** bbolt commits are **batched** (by default every 100ms, or after enough writes), so a hundred puts don't make a hundred backend commits. The WAL sync count follows the Raft rounds. Two batching regimes on two different files. Mixing them up is why "etcd is slow" reports so often blame the wrong one.

### 6. Make the disk slow and see which number moves

Show the placement is causal, not incidental. In a second terminal, start a slow writer on the same disk:

```sh
ssh zain@10.10.10.160 'sudo dd if=/dev/zero of=/var/lib/etcd/ballast bs=1M count=2000 oflag=dsync'
```

While it runs, repeat step 4 in the first terminal. Then stop `dd` (Ctrl-C) and remove the file:

```sh
ssh zain@10.10.10.160 'sudo rm -f /var/lib/etcd/ballast'
```

:white_check_mark: **Expect:** the mean `wal_fsync` rises a lot. `backend_commit` rises less.

**Why:** every WAL `fsync` now queues behind `dd`'s synchronous writes. If your `fsync` p99 goes past 10ms, you have met the number [module 2.5's](../../phases/02-etcd.md#m2-5) `hardware` doc warns about, on a 35 W i5, on purpose.

## Takeaway

> The leader sends to its peers, then syncs its WAL. A follower syncs its WAL, then answers. Applying committed entries doesn't wait for this round's `fsync`.

## Write down

- [ ] The ordered sequence with the `fsync` placed, each step with a `file:line`. This is [the checklist's](../../phases/02-etcd.md#checklist) *leader write path* artifact and one of [the capstone's](../../phases/02-etcd.md#capstone) required citations.
- [ ] Your measured mean `fsync`, and what it was during step 6.

??? question "Check yourself"
    A three-member cluster commits an entry with acknowledgements from the two followers, before the leader's own `fsync` finishes. The leader then crashes. Is the entry lost?

    ??? success "Answer"
        No. Two of three members hold it durably, which is a quorum. The next leader must come from members with the most up-to-date log, so it has the entry. The leader's own copy was never needed for the commit.

## Clean up

```sh
etcdctl del --prefix /fsync/
ssh zain@10.10.10.160 'ls -l /var/lib/etcd/ballast'    # must say "No such file"
```

**Make sure the ballast file is gone.** 2GB left in `/var/lib/etcd` on a 10G guest would make [the quota drill](23-fill-the-quota.md) fail for the wrong reason. The topology stays up for the next lab.
