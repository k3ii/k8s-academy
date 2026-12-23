<a id="the-ready-advance-contract"></a>
# What the library obliges its caller to do, in order

!!! abstract "At a glance"
    **You will learn:** the strict order a caller must follow between receiving a `Ready` and calling `Advance()`, cited by `file:line` in `etcd-io/raft`, and what breaks when each step is out of order. The library has **no disk, no network and no clock**. Each of those is the caller's job, and this lab is the list.

    **Before you start:** no topology. You work on [`forge`](../../strands/lab-topologies.md#build-guest) in the `~/src/etcd` and `~/src/raft` clones from [lab 1](01-two-blobless-clones.md). Answer [module 2.2's](../../phases/02-etcd.md#m2-2) `raft/design.md` and `raft/doc.go` reading questions first.

## Why this matters

Raft in etcd is a library that does no I/O. It tells its caller what to write, send and apply, and the caller must do those things in the right order. This lab sits between two live-cluster labs on purpose. The contract you extract here is what makes [lab 14's](14-where-the-fsync-sits.md) `fsync` measurement mean something. Read the raft version pinned in etcd's `go.mod`, the one you recorded in [lab 3](03-prove-the-raft-extraction.md), not `main`. Otherwise your citations describe a library this cluster isn't running.

## Steps

### 1. Check out the version etcd uses

```sh
cd ~/src/etcd && grep 'go.etcd.io/raft' go.mod server/go.mod 2>/dev/null
cd ~/src/raft && git checkout <that-version-tag>
```

:white_check_mark: **Expect:** a line like `go.etcd.io/raft/v3 v3.6.0` in both files. The raft clone checks out that tag (`v3.6.0` for etcd 3.6).

### 2. Find the contract in prose

```sh
grep -n 'Ready' doc.go | head -40
```

Extract the ordered list. A caller does four things with a `Ready`: write, send, apply, and one more that is easy to miss because the paper has no word for it. Name all four, in order.

:white_check_mark: **Expect:** a numbered list in `doc.go`:

1. Write `HardState`, `Entries` and `Snapshot` to stable storage.
2. Send `Messages`, but only after the latest `HardState` and all earlier batches' entries are persisted.
3. Apply `Snapshot` and `CommittedEntries` to the state machine.
4. Call `Advance()`. This is the easy one to miss.

**Why:** the steps may run in parallel, except for the rule in step 2. That one ordering constraint is the safety-critical one.

### 3. Find the type behind the prose

```sh
git grep -n -A 40 'type Ready struct'
```

For each field, say who consumes it: the disk, the network, the state machine, or the library itself on the next round.

:white_check_mark: **Expect:** the struct in `node.go`. Its comments repeat the contract: `HardState` and `Entries` are "to be saved to stable storage BEFORE Messages are sent". `CommittedEntries` "have previously been appended to stable storage". `MustSync` says whether the write must be durable.

### 4. Answer the ordering question three times

For each mistake, say what a reader could observe afterwards:

- messages sent **before** the entries and hard state are persisted;
- `Advance()` called before the entries are persisted;
- committed entries applied before the hard state is persisted.

One of these three can lose a committed entry across a crash. Say which one, and why the other two are not the same kind of problem.

:white_check_mark: **Expect:** sending before persisting is the unsafe one.

**Why:** a follower that acknowledges an entry, or grants a vote, before writing it down has made a promise it can't keep after a crash. The leader counts that promise towards a quorum. Calling `Advance()` early breaks the library's bookkeeping, since it is the signal that the batch is done. Applying committed entries early is allowed: `doc.go` lets apply run in parallel with the write, because those entries are already durable on a quorum.

### 5. Look for an exception

Search for anything that lets the writes happen asynchronously:

```sh
grep -n -iE 'async|storage write|MustSync' doc.go raft.go node.go | head -20
```

If there is one, say what the caller must do instead.

:white_check_mark: **Expect:** a section in `doc.go` called "Usage with Asynchronous Storage Writes", and a `Config.AsyncStorageWrites` field in `raft.go`.

**Why:** with that option on, the caller doesn't call `Advance()` (`node.go` and `rawnode.go` say it must not). Writes and applies arrive as `MsgStorageAppend` and `MsgStorageApply` messages to local threads, and each carries response messages that may only be delivered after its write completes. The order is the same, but it is enforced through messages instead of the loop. etcd 3.6 does **not** turn this on, so [lab 14](14-where-the-fsync-sits.md) reads the classic loop.

### 6. Find what drives the clock

The library doesn't sleep. Something else drives it:

```sh
git grep -n 'func (n \*node) Tick\|Tick()' -- '*.go' | head
```

Then say what unit `--heartbeat-interval` is measured in from the library's point of view, and what that means for a caller whose ticks are late.

:white_check_mark: **Expect:** `func (n *node) Tick()` in `node.go`. If the node is busy, it drops the tick and logs `A tick missed to fire. Node blocks too long!`.

**Why:** the library counts ticks, not milliseconds. etcd calls `Tick()` once per `--heartbeat-interval`, and the election timeout is a number of ticks. If the leader's process stalls (in `fsync`, in GC, on a swapped page), its heartbeats go out late. Followers, whose ticks keep arriving, time out and start an election. A cluster that is merely slow starts electing. That's behind most "etcd is flapping" reports, and you cause it on purpose in [lab 25](25-what-this-disk-violates.md).

## Takeaway

> The raft library has no disk, no network and no clock. Its safety depends on the caller persisting before it sends.

`doc.go` states this order in one place, as rules, not advice. That is unusual, and it's because the library's correctness depends on its caller.

## Write down

- [ ] The four-step order, with a `file:line` for each claim.
- [ ] Your answer to step 4.

This is half of [the checklist's](../../phases/02-etcd.md#checklist) *leader write path* item. [Lab 14](14-where-the-fsync-sits.md) is the other half: where the `fsync` goes.

??? question "Check yourself"
    `doc.go` lets messages be sent while entries "from the same batch" are still being persisted. Doesn't that contradict the rule?

    ??? success "Answer"
        No. That exception is for the leader's outgoing appends: the leader can write to its disk in parallel with its followers (Raft thesis, section 10.2.1). The leader's own copy counts towards the quorum only after it is durable. A follower's acknowledgement is held back until after the write. [Lab 14](14-where-the-fsync-sits.md) finds this in etcd's code.

## Clean up

```sh
cd ~/src/raft && git checkout main
```

Or leave it on the tag and note that you did. Nothing else was created, and no topology was involved.
