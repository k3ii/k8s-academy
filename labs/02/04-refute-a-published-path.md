<a id="refute-a-published-path"></a>
# Break one published citation, on purpose

!!! abstract "At a glance"
    **You will learn:** to take a path or symbol cited in a pre-2023 etcd article and show, with a sha or a `file:line`, either where it lives now or that it is gone. Refuting someone else's citation is the drill. The article is disposable.

    **Before you start:** both clones from [lab 1](01-two-blobless-clones.md), on [`forge`](../../strands/lab-topologies.md#build-guest). No topology is needed. Read techniques 4 and 5 of [the method](../../strands/source-archaeology.md#method): the pickaxe, and blame walked backwards. You may not reuse the answers from labs 2 and 3. Pick a *third* symbol.

## Why this matters

Most 2019–2022 citations into etcd's storage layer are broken by [the `mvcc/` move](02-date-the-mvcc-move.md) alone, and most into consensus by [the extraction](03-prove-the-raft-extraction.md). Those are easy. The interesting refutations are the ones where the file still exists but the function inside it was renamed, split or inlined, because a careless reader will believe those citations. This is the first time in the curriculum the answer must be a sha, not a paragraph.

## Steps

### 1. Pick one claim

Any etcd storage or watch write-up from 2019–2022 will do. Conference slides and vendor blogs are the best source, because they paste paths. From one paragraph, take exactly one claim of the form *"X is in `path/to/file.go`"* or *"the function `F` does Y"*.

:white_check_mark: **Expect:** the claim written down as one sentence, before you check it.

**Why:** an unstated claim can't be proven false.

### 2. Check the cheap way first

```sh
cd ~/src/etcd
ls path/to/file.go 2>&1
git grep -n 'func F' -- '*.go' | head
```

:white_check_mark: **Expect:** one of two outcomes:

- `git grep` finds `F` under a different path. You have your answer, and step 3 dates the move.
- `git grep` finds nothing. The symbol was renamed or deleted, and only the pickaxe will find it.

### 3. Run the pickaxe across all history

```sh
git log -S'F(' --oneline -- '*.go' | head -3      # newest commits that changed the count of the string
git log -S'F(' --oneline -- '*.go' | tail -3      # oldest: where it was introduced
git log -G'func F' --oneline -- '*.go' | head -3  # commits whose diff matches the regex
```

:white_check_mark: **Expect:** a short list of commits. `git log` prints newest first, so the removal or latest change is at the top and the introduction is at the bottom.

### 4. Read the diff that ended it

Call the newest sha from step 3 `R`:

```sh
git show --stat <R>
git show <R> -- '*.go' | grep -E '^[-+].*F\(' | head
```

:white_check_mark: **Expect:** `-` lines where `F` was removed and, often, `+` lines that show what replaced it. Call the replacement `G`.

### 5. State the refutation

Use the form [the standard](../../strands/source-archaeology.md#drills) demands:

- *"The article says `F` is in `A`. As of `<sha>` it is in `B` at line `N`."*, or
- *"As of `<sha>` it no longer exists. It was replaced by `G`."*

:white_check_mark: **Expect:** one sentence, with a sha in it.

:warning: **Refute the right thing.** "The path is wrong" is not a refutation if the article's real claim was about behaviour and the path was incidental. Say which of the two you broke.

### 6. Make it checkable by someone hostile

Have the exact command that produces the evidence on one line, and run it fresh:

```sh
git grep -n 'func G' -- '*.go'
```

:white_check_mark: **Expect:** the output matches the `file:line` in your sentence.

## Takeaway

> A refutation is a sentence plus a command anyone can rerun. Without the sha, it's an opinion.

## Write down

- [ ] The refutation sentence, the command that proves it, and its output. That is [the checklist's](../../phases/02-etcd.md#checklist) *one broken pre-2023 citation refuted* item.

## Clean up

Nothing was created. Steps 2 to 4 pulled some blobs into the clone, which is the clone doing its job. Both clones stay for the phase.
