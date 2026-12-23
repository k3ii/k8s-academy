<a id="prove-the-raft-extraction"></a>
# Raft is a second repository, and here is when it became one

!!! abstract "At a glance"
    **You will learn:** to show with a commit or a `go.mod` line that the Raft library is no longer inside `etcd-io/etcd`, and to say when it left. After this, any article that reads Raft and the store in one clone is dated on sight.

    **Before you start:** both clones from [lab 1](01-two-blobless-clones.md), on [`forge`](../../strands/lab-topologies.md#build-guest). No topology is needed. Skim [the stale-paths list](../../strands/source-archaeology.md#stale-paths).

## Why this matters

This is the second of the two moves that are yours this phase. Older articles walk from etcd's server code straight into the Raft algorithm, as if both lived in one tree. They no longer do. This lab finds the commit that deleted the old copy, and shows why a symbol can still turn up in both repos.

## Steps

### 1. Ask the current tree where Raft comes from

```sh
cd ~/src/etcd
grep -rn 'go.etcd.io/raft' server/go.mod go.mod 2>/dev/null
```

:white_check_mark: **Expect:** both `go.mod` files require `go.etcd.io/raft/v3` at a pinned version. Record the line verbatim.

**Why:** a module requirement is a citation with a version in it.

### 2. Confirm the code is gone, not just re-imported

Look for the directory old articles cite, then for the commit that deleted it:

```sh
ls raft 2>&1 | head -1
git log --oneline --diff-filter=D -- raft/raft.go | head -3
```

:white_check_mark: **Expect:**

- `ls` says `No such file or directory`.
- The **top** line is the deletion you want, a commit titled like `Remove raft from etcd`. Lines below it are much older deletions from 2014 reshuffles of the same path. Ignore them.

**Why:** `--diff-filter=D` is technique 3. It finds the commit that *deleted* a path, which is the one commit that `git log <path>` on the current tree can never show you.

### 3. Date the deletion

Call the top sha from step 2 `D`:

```sh
git show -s --format='%H %ci %s' <D>
git tag --contains <D> | grep -E '^v3\.[0-9]+\.[0-9]+$' | sort -V | head -2
```

:white_check_mark: **Expect:** a commit from late 2022. The first release that contains it is a 3.6 release. Every 3.5 release still carries a top-level `raft/` directory.

### 4. Look from the raft repo's side

```sh
cd ~/src/raft
head -3 go.mod
git log --oneline | tail -5
```

:white_check_mark: **Expect:**

- `go.mod` declares `module go.etcd.io/raft/v3`.
- The *oldest* commits are etcd's own past, from 2014, with messages like `raft: move to raft pkg`.

**Why:** the extraction kept the history. So the bottom of this log is etcd's history, which is why a symbol can be found in both repos and be current in only one.

### 5. Search for a Raft symbol in both clones

Pick a word from Figure 2's vocabulary, such as `MsgVote` or `Ready`:

```sh
(cd ~/src/etcd && git grep -n 'MsgVote' -- '*.go' | head -3)
(cd ~/src/raft && git grep -n 'MsgVote' -- '*.go' | head -3)
(cd ~/src/etcd && git grep -ln 'Ready()' -- 'server/*.go' | head -3)
```

:white_check_mark: **Expect:**

- In `~/src/etcd`, the hits are *consumers*: `raftpb.MsgVote` used in `server/etcdserver/api/rafthttp/` tests, and `Ready()` called from `server/etcdserver/raft.go`.
- In `~/src/raft`, the hits are the implementation: `doc.go`, `raft.go` and friends.

**Why:** an article that walks from `Ready()` into the algorithm inside one clone was written before the deletion in step 2. Now you can say which commit made it stale.

## Takeaway

> etcd *uses* Raft through `go.etcd.io/raft/v3`. The algorithm lives only in `etcd-io/raft`.

## Write down

- [ ] The second `Was → Is` row: `etcd-io/etcd/raft/` → `etcd-io/raft`, with the deletion sha or the `go.mod` line as the identifier. Both archaeology rows that [the checklist](../../phases/02-etcd.md#checklist) asks for are now done.
- [ ] The pinned version from step 1. When [module 2.2](../../phases/02-etcd.md#m2-2) reads `raft/doc.go`, read it at *that* version, not at `main`.

## Clean up

Nothing was created. Both clones stay.
