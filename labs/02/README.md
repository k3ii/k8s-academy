# Labs — Phase 2, etcd internals

29 hands-on labs, meant to be done in order. You learn to cite etcd's source by commit, wire a three-member cluster by hand, and then take it apart: MVCC revisions, Raft, watch, compaction and defrag. The phase ends by corrupting, partitioning and restoring the cluster on purpose.

!!! tip "How each lab works"
    Each lab starts with an **At a glance** box that lists what you'll learn and what must already be running, followed by a short **Why this matters**. Next come numbered **steps**. Each step is followed by a collapsed :white_check_mark: **Expect**: run the step, predict the result, then open it to check before moving on, and the key results get a one-line **Why**. Each lab ends with a **Takeaway**, a **Write down** checklist for your notes, and a **Clean up** section.

    Background on why each module exists is in the [Phase 2 reading](../../phases/02-etcd.md). These pages hold only what you type and what you should see.

!!! note "No Kubernetes in this phase"
    No kubelet, no CNI, no controllers: just etcd. That's why a phase this long fits a small homelab, and why it gives the most depth per MB of any phase.

## What's running when

| Labs | Environment | Notes |
|---|---|---|
| 1–4, 13 | [`forge`](../../strands/lab-topologies.md#build-guest) only | No cluster needed. The two blobless clones from lab 1 stay there all phase, and every `file:line` you cite refers to a sha in one of them |
| 5–28 | [`etcd-only`](../../strands/lab-topologies.md#etcd-only): three members at `.160`–`.162` | 3.0GB of the [9.5GB budget](../../strands/lab-topologies.md#ceiling). Built in lab 5 and kept up throughout |
| 29 | `etcd-only`, then destroyed | Lab 29 ends the cluster and the phase |

The phase is pinned to **etcd 3.6**: [lab 5](05-three-members-by-hand.md) installs the newest 3.6 patch release, not the newest release. The cluster is **deliberately unencrypted**. [Lab 5](05-three-members-by-hand.md) explains why. Every command here is one `--cacert/--cert/--key` triple short of what you'd run against a kubeadm cluster's etcd.

!!! warning "Clean up after every lab, except where it says not to"
    Cleaning up means deleting what the lab created, not tearing down the cluster. Two labs leave the store dirty on purpose, because a compaction with nothing to compact measures nothing: [lab 17](17-synced-unsynced-victim.md) keeps its keys for [lab 20](20-compaction-frees-no-disk.md), and lab 20 keeps its inflated `db` for [lab 21](21-defrag-frees-disk-and-blocks.md). Their Clean up sections say so. Don't tidy past them.

## Module 2.0 — Source archaeology

Labs 1–4 · [Module reading](../../phases/02-etcd.md#m2-0)

| # | Lab | What it shows |
|---|---|---|
| 1 | [Two clones, and an entry point that resolves](01-two-blobless-clones.md) | The tree every citation this month is checked against, and the sha that makes it checkable. |
| 2 | [The release that moved `mvcc/` under `server/`](02-date-the-mvcc-move.md) | `git log --follow` across a rename, cross-checked from the other end so one technique isn't one result. |
| 3 | [Raft is a second repository](03-prove-the-raft-extraction.md) | `--diff-filter=D` finds the commit that deleted a path, which the current tree never shows. |
| 4 | [Break one published citation, on purpose](04-refute-a-published-path.md) | The pickaxe, and the first answer that has to be a sha, not a paragraph. |

## Module 2.1 — MVCC and revisions

Labs 5–10 · [Module reading](../../phases/02-etcd.md#m2-1)

| # | Lab | What it shows |
|---|---|---|
| 5 | [Three members, wired together by hand](05-three-members-by-hand.md) | The flags the restore drill depends on, met three weeks early as "the flags that made it start". |
| 6 | [Predict which historical reads survive a compaction](06-ten-writes-and-a-compaction.md) | **[Gate condition 3](../../phases/02-etcd.md#gate).** The prediction is the exercise. The run only marks it. |
| 7 | [One raw bbolt key, decoded](07-decode-a-bbolt-key.md) | The bbolt key is the revision, and the value carries the user key: the reverse of what most people assume. |
| 8 | [The transaction that puts two revisions inside one](08-what-sub-is-for.md) | `sub` is invisible to the API, which is why lab 7 had to read raw bytes. |
| 9 | [The index is in memory, and it is not free](09-what-a-read-consults-first.md) | Deleting keys doesn't give the memory back. Only compaction does. |
| 10 | [A stale read you caused on purpose](10-linearizable-versus-serializable.md) | **Closes the question [Phase 1 left open](../01/06-resourceversion-moves.md)**, and shows a wrong answer arriving with no error. |

## Module 2.2 — Raft, the library versus the server

Labs 11–15 · [Module reading](../../phases/02-etcd.md#m2-2)

| # | Lab | What it shows |
|---|---|---|
| 11 | [One leader, three logs, and a handover you asked for](11-find-the-leader-and-move-it.md) | The gap between committed and applied, which every later module lives in. |
| 12 | [An election you did not ask for](12-kill-the-leader-read-the-term.md) | A failed write isn't always a write that didn't happen. Consistent doesn't mean exactly-once. |
| 13 | [What the library obliges its caller to do, in order](13-the-ready-advance-contract.md) | No disk, no network, no clock. The library counts ticks, and that's why slow clusters hold elections. |
| 14 | [The leader write path, with the `fsync` in the right place](14-where-the-fsync-sits.md) | Why a leader may send before it syncs and a follower may not. |
| 15 | [2.C5 — cut one member off the peer port](15-partition-one-member.md) | A member that's healthy, answering, and refusing to serve. Only the client network still works. |

## Module 2.3 — Watch

Labs 16–19 · [Module reading](../../phases/02-etcd.md#m2-3)

| # | Lab | What it shows |
|---|---|---|
| 16 | [A watch that starts in the past](16-resume-a-watch-from-a-revision.md) | Nothing marks where replay ends and live events begin, which is why informers list before they watch. |
| 17 | [Three sets a watcher can be in](17-synced-unsynced-victim.md) | A watcher doesn't choose its set. One that falls behind is fed by a periodic sweep of the store, not from the write path. |
| 18 | [Delete the history a watcher is still standing in](18-compact-under-a-live-watcher.md) | Two callers, two consequences, one error value. |
| 19 | [One compaction, four layers, and the relist at the top](19-the-chain-four-layers-up.md) | **[Gate condition 1](../../phases/02-etcd.md#gate).** The only lab in the curriculum graded on recall. |

## Module 2.4 — Compaction, defrag and bbolt

Labs 20–23 · [Module reading](../../phases/02-etcd.md#m2-4)

| # | Lab | What it shows |
|---|---|---|
| 20 | [Compaction moves one number and not the other](20-compaction-frees-no-disk.md) | "We compacted and the disk is still full" isn't a bug in any layer. |
| 21 | [Defrag returns the disk and stops the member](21-defrag-frees-disk-and-blocks.md) | bbolt has one writer at a time, so there's no incremental defrag. Never use `--cluster`. |
| 22 | [History that disappears while you are not looking](22-auto-compaction-runs-without-you.md) | The setting a real cluster ships with, and why `ErrCompacted` is usually nobody's fault. |
| 23 | [2.C4 — drive it into `NOSPACE` and get it back](23-fill-the-quota.md) | Deleting keys doesn't lower `dbSize`, so the alarm stays. The recovery has exactly one correct order: compact, defrag, then disarm. |

## Module 2.5 — Failure, corruption and recovery

Labs 24–28 · [Module reading](../../phases/02-etcd.md#m2-5)

| # | Lab | What it shows |
|---|---|---|
| 24 | [Three kinds of file, and which one you cannot lose](24-the-on-disk-trio.md) | A member that can't be repaired is removed and re-added, not fixed. |
| 25 | [Predict which timing this hardware breaks](25-what-this-disk-violates.md) | **"etcd is slow" isn't a claim until it names a histogram.** This small box fails the way production does. |
| 26 | [2.C1 — write garbage into one page](26-corrupt-a-member.md) | The quiet corruption is the dangerous one: healthy, elected, and serving different answers. |
| 27 | [2.C2 — stop two of three](27-lose-quorum.md) | `--force-new-cluster` isn't a repair. It's the operator stepping outside the protocol. |
| 28 | [2.C3 — put the cluster back, and count what you lost](28-restore-from-snapshot.md) | A restore rolls back the whole keyspace, and no error tells you what was lost. |

## Capstone

Lab 29 · [Module reading](../../phases/02-etcd.md#capstone)

| # | Lab | What it shows |
|---|---|---|
| 29 | [The capstone — one sitting, two artifacts, four citations](29-the-capstone-writeup.md) | Graded as much on whether your `file:line` references hold up as on whether the cluster came back. |

Labs 15, 23, 26, 27 and 28 are the phase's [chaos drills](../../phases/02-etcd.md#chaos), 2.C1 to 2.C5. Their titles carry the drill number.
