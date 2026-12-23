<a id="the-sig-tour-in-call-order"></a>
# The tour the SIG wrote, read with the source open

!!! abstract "At a glance"
    **You will build:** the call path from *"a pod appears"* to *"a node is chosen"*, as a numbered list of functions in call order, each with the file it lives in. You derive it from the SIG's guided tour, `scheduling_code_hierarchy_overview.md`, with the tree open beside it.

    **Before you start:** no topology; a clone on [`forge`](../../strands/lab-topologies.md#build-guest) is all you need. Nothing earlier in this phase. This is the first thing to read, and [the area says so](../../strands/source-reading.md#area-3-scheduler).

    **Keep it running:** the clone. Every lab in this phase reads from it.

## Why this matters

The SIG wrote a guided tour of `pkg/scheduler` for exactly this purpose. Reading `schedule_one.go` without it is the waste the area warns about. The list you build here is the map for the rest of the phase. [Lab 2](02-eleven-points-and-what-an-error-does.md) turns it into a table of extension points, and [lab 18](18-find-the-queue-yourself.md) returns to one of the stale paths you'll find.

## Setup

### 1. Clone the tree and record its sha

```sh
ssh zain@10.10.10.125
ls ~/src/kubernetes || git clone --filter=blob:none https://github.com/kubernetes/kubernetes ~/src/kubernetes
cd ~/src/kubernetes && git rev-parse --short HEAD    # record this; every citation this phase belongs to it
ls pkg/scheduler
```

If a previous phase already made this clone, `git pull` and record the new sha rather than reusing the old one. The clone convention and why the sha matters are [in the archaeology strand](../../strands/source-archaeology.md#clone).

:white_check_mark: **Expect:** a short sha, and a directory listing that includes `schedule_one.go`, `scheduler.go` and `framework/`.

## Steps

### 1. Read the SIG doc once, without the source

Read `scheduling_code_hierarchy_overview.md` ([item 1 of the area](../../strands/source-reading.md#area-3-scheduler)) top to bottom, at reading speed. It is about 22 KB of prose.

:white_check_mark: **Expect:** a rough picture of the path from the scheduler's main loop to a chosen node, with no code open yet.

### 2. Read it again with `pkg/scheduler` open

Stop at every function the doc names and confirm it exists where the doc says it does. Some will have moved.

:white_check_mark: **Expect:** most functions where the doc puts them, and one or two that live somewhere else now.

### 3. Build the list

For each step, write the function, its file, and one clause on what it does. Stop where a node has been chosen. The bind is [a later lab](13-why-the-bind-is-async.md).

Then count how many entries are in `schedule_one.go` and how many are somewhere else.

:white_check_mark: **Expect:** fifteen to thirty steps, and most of them **outside** `schedule_one.go`.

**Why:** the entry point isn't where the interesting code is. The main loop is short. Almost everything the doc walks through happens in the queue (a whole module of its own) or inside plugins the framework calls by interface.

### 4. Mark every stale path

Mark each place the doc names a path that is now wrong, and write the current location beside it. Don't fix them silently. The count is the finding, and [one of them is this phase's canonical stale case](18-find-the-queue-yourself.md).

:white_check_mark: **Expect:** one or two stale paths.

**Why:** a tour written against a moving tree ages. **The SIG docs are accurate about structure and unreliable about paths.** Take the narrative from them and the paths from the tree.

## Takeaway

> The scheduler's main loop is short. The work is in the queue and in plugins called by interface.

## Write down

- [ ] The numbered call path.
- [ ] The sha it was derived against.
- [ ] The stale paths, with the current location beside each.

## Clean up

Nothing to delete. Keep the clone. No topology to release: none exists yet, and [none does until lab 6](06-three-rejections-three-plugins.md).

??? info "Resource notes"
    A blobless clone of k/k and no cluster anywhere. [`forge` is 1536MB](../../strands/build-mechanics.md#forge) and reading costs nothing. [The first thing in this phase that doesn't fit](07-fifteen-thirty-six-will-not-link-a-scheduler.md) is six labs away.
