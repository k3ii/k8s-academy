<a id="date-the-mvcc-move"></a>
# The release that moved `mvcc/` under `server/`

!!! abstract "At a glance"
    **You will learn:** to name the release that first shipped `mvcc/` under `server/`, and the later one that first shipped the current `server/storage/mvcc/` path. You support each answer two independent ways: a commit sha from `git log --follow`, and a tag that contains that sha.

    **Before you start:** the etcd clone from [lab 1](01-two-blobless-clones.md), on [`forge`](../../strands/lab-topologies.md#build-guest). No topology is needed. Read technique 2 of [the method](../../strands/source-archaeology.md#method).

## Why this matters

Most etcd storage-layer writing cites `mvcc/...` paths that no longer exist. This is the first of [the two moves that are yours this phase](../../phases/02-etcd.md#m2-0). Once you can date a move, you can date any article that cites the old path.

## Steps

### 1. Follow the file back through the renames

```sh
cd ~/src/etcd
git log --follow --oneline -- server/storage/mvcc/key_index.go | tail -20
```

:white_check_mark: **Expect:** the oldest commits, at the bottom, touched the file under a path that isn't the one you asked about.

### 2. Find the renames themselves

Don't eyeball it. Ask git for the commits where the name changed:

```sh
git log --follow --name-status --diff-filter=R --format='%H %s' \
  -- server/storage/mvcc/key_index.go | head -20
```

:white_check_mark: **Expect:** several `R` lines, newest first. Two of them matter here:

- `mvcc/key_index.go` → `server/mvcc/key_index.go`: the move under `server/`.
- `server/mvcc/key_index.go` → `server/storage/mvcc/key_index.go`: the later move into `storage/`.

Older lines show even earlier names (`storage/`, `internal/mvcc/`). The path moved more than once.

### 3. Date each move

Call the sha of the move under `server/` `S1`, and the sha of the move into `storage/` `S2`. For each one:

```sh
git show -s --format='%H %ci %s' <S>
git tag --contains <S> | grep -E '^v3\.[0-9]+\.[0-9]+$' | sort -V | head -3
```

:white_check_mark: **Expect:** the first tag in each list is the first release that shipped that move. The two answers are different minor releases, one apart.

:warning: **Trap:** `git tag --contains` lists *every* tag that contains the sha, including release candidates and later minors. Sort it, and read it as "the earliest of these", not "the first line printed".

### 4. Cross-check from the other end

Don't use the answers you just got. Ask what the layout was in releases on either side:

```sh
git ls-tree --name-only v3.4.0  | head -40
git ls-tree --name-only v3.5.0  | head -40
git ls-tree --name-only v3.5.0 server/
git ls-tree --name-only v3.6.0 server/
```

:white_check_mark: **Expect:**

- `v3.4.0` has a top-level `mvcc/`. `v3.5.0` has none, and has `server/` instead.
- `v3.5.0`'s `server/` holds `mvcc`. `v3.6.0`'s `server/` holds `storage` instead.

**Why:** those two brackets check step 3 independently.

### 5. Repeat for one more file

Do steps 2 and 3 for `server/storage/mvcc/revision.go`, which [module 2.1](../../phases/02-etcd.md#m2-1) reads next. One result could be luck. Two is a technique.

:white_check_mark: **Expect:** the same two shas and the same two releases.

:warning: **If `--follow` shows nothing before the move,** you cloned with `--depth 1` after all. The technique needs the history that [lab 1](01-two-blobless-clones.md) told you to keep.

## Takeaway

> `--follow` crosses a rename. `git tag --contains`, sorted, turns the rename's sha into a release.

## Write down

- [ ] The `Was → Is` row for this move: `mvcc/key_index.go` → `server/storage/mvcc/key_index.go`, with both shas and both releases. Format it as [the checklist](../../phases/02-etcd.md#checklist) asks: a path, an arrow, a path, and the identifiers a hostile reader would use to check you.

One of the two archaeology rows is now done.

??? question "Check yourself"
    An article cites `server/mvcc/kvstore.go`. Roughly when was it written?

    ??? success "Answer"
        Against the 3.5 line: after the move under `server/` and before the move into `server/storage/`. Steps 3 and 4 give you the exact releases on either side.

## Clean up

Nothing was created. The clone stays. [Lab 3](03-prove-the-raft-extraction.md) uses the other one.
