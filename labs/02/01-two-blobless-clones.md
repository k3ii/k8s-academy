<a id="two-blobless-clones"></a>
# Two clones, and an entry point that resolves

!!! abstract "At a glance"
    **You will build:** blobless clones of `etcd-io/etcd` and `etcd-io/raft` on [`forge`](../../strands/lab-topologies.md#build-guest), with full history, plus a one-line receipt proving that `server/storage/mvcc/key_index.go` exists in the tree you cloned.

    **Before you start:** read [module 2.0's reading](../../phases/02-etcd.md#m2-0): [the method](../../strands/source-archaeology.md#method) and [the seven recorded moves](../../strands/source-archaeology.md#stale-paths). No topology is needed. `forge` is up whatever topology is running, [because it isn't part of one](../../strands/lab-topologies.md#build-guest). You won't need a lab guest until [lab 5](05-three-members-by-hand.md).

    **Keep it running:** both clones stay on `forge` for the whole phase, and for [Phase 3](../../phases/03-api-machinery.md).

## Why this matters

This lab is the setup for the next three, and for the rest of the curriculum. Every phase from here on cites source code, and every citation is checked against a tree that lives here. A citation is only true against one commit, so you also record which commit that is.

## Steps

### 1. Clone both repos, blobless

```sh
mkdir -p ~/src && cd ~/src
git clone --filter=blob:none https://github.com/etcd-io/etcd
git clone --filter=blob:none https://github.com/etcd-io/raft
```

:white_check_mark: **Expect:** two directories, `~/src/etcd` and `~/src/raft`.

**Why:** a [blobless clone](../../strands/source-archaeology.md#clone) has every commit, and fetches file contents only when you ask for them. `--depth 1` is the wrong shortcut: it has one commit, and the next two labs are built to fail without history.

### 2. Confirm the entry point resolves

```sh
cd ~/src/etcd
git log -1 --format='%H %d %ci'
ls -l server/storage/mvcc/key_index.go
git grep -n 'func (ki \*keyIndex) compact' -- server/storage/mvcc/key_index.go
```

:white_check_mark: **Expect:** `key_index.go` is present under `server/storage/mvcc/`, and `git grep` finds `compact` as a method on `*keyIndex`.

:warning: **If either fails,** you cloned something else, or you checked out a tag old enough to predate the move. [Lab 2](02-date-the-mvcc-move.md) dates that move exactly.

### 3. Record which release you are reading

Every `file:line` you write for the next month is only true against one commit.

```sh
git describe --tags
git tag --sort=-v:refname | grep -E '^v3\.[0-9]+\.[0-9]+$' | head -5
```

:white_check_mark: **Expect:**

- `git describe --tags` prints a tag plus a commit count and a sha, for example `v3.8.0-alpha.0-655-gf85a0b355`. The nearest tag on `main` is usually a pre-release, not the newest release.
- The second command lists the five newest releases.

**Why:** you are on `main`, not on a release. Saying so in a write-up is the difference between a citation that survives checking and one that doesn't.

### 4. Do the same in the raft clone

```sh
cd ~/src/raft
git log -1 --format='%H %d %ci'
ls -l raft.go
git describe --tags
```

:white_check_mark: **Expect:** `raft.go` sits at the repo root, not under any `server/` path. [Lab 3](03-prove-the-raft-extraction.md) is about that difference.

### 5. Note the cost

```sh
du -sh ~/src/etcd ~/src/raft
```

Run it again after [lab 4](04-refute-a-published-path.md).

:white_check_mark: **Expect:** a few tens of MB now. The number grows later, because a blobless clone fetches blobs as you read them.

## Takeaway

> A `file:line` is a claim about one commit. Record the sha before you record the line.

## Write down

- [ ] The etcd commit sha from step 2, at the top of your phase notes. Every `file:line` in [the capstone](../../phases/02-etcd.md#capstone) is a claim about *that* sha, and [gate condition 2](../../phases/02-etcd.md#gate) is checked against it.
- [ ] The newest release tag from step 3.
- [ ] The raft commit sha from step 4.

## Clean up

Nothing to delete. The clones stay for the whole phase, and [Phase 3](../../phases/03-api-machinery.md) reads the apiserver's storage layer down onto them. No topology was involved.

??? info "Resource notes"
    The two clones start well under 100 MB together, and grow as you read. They live on `forge`'s disk, not in a topology, so they survive every teardown in this phase on purpose: the citations outlive the cluster.
