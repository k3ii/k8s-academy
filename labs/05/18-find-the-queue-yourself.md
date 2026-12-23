<a id="find-the-queue-yourself"></a>
# The archaeology case: the path in the documentation no longer exists

!!! abstract "At a glance"
    **You will build:** the current location of the scheduler's queue implementation, found by search rather than by following a link. Record the sha you found it at, the path the documentation gives, and one sentence on how you established which is live and which is stale.

    **Before you start:** no topology. This is reading on [`forge`](../../strands/lab-topologies.md#build-guest). You've done [the SIG tour](01-the-sig-tour-in-call-order.md), where you already noted paths that didn't resolve.

## Why this matters

This is the stale path the phase makes a set-piece of, and [the area names it as the canonical archaeology case](../../strands/source-reading.md#area-3-scheduler). The technique matters more than the answer, because the answer will move again. [The gate](../../phases/05-scheduler.md#gate) asks you to name a stale documentation path and the current location; this lab is that answer.

## Steps

### 1. Start from the wrong path on purpose

Look for `pkg/scheduler/internal/queue` in the tree, in the tree's docs, and in the SIG's contributor docs, which live in a different repository:

```sh
ls pkg/scheduler/internal/queue 2>&1
grep -rn 'internal/queue' --include='*.md' ~/src/kubernetes/ | head
curl -s https://raw.githubusercontent.com/kubernetes/community/main/contributors/devel/sig-scheduling/scheduler_queues.md | grep -n 'internal/queue'
```

:white_check_mark: **Expect:** `No such file or directory`, few or no hits in `kubernetes/kubernetes` itself, and links to `pkg/scheduler/internal/queue/…` in the community doc.

### 2. Find where the code went, without being told

Search for the thing rather than the place. A type name is more durable than a directory:

```sh
grep -rn 'SchedulingQueue interface' --include='*.go' pkg/scheduler/
grep -rln 'activeQ\|backoffQ\|unschedulablePods' --include='*.go' pkg/scheduler/ | sort
```

:white_check_mark: **Expect:** `type SchedulingQueue interface` in `pkg/scheduler/backend/queue/scheduling_queue.go`, and the other hits mostly in that same directory.

### 3. Establish that what you found is live, not a copy

Three checks, all cheap. Doing all three is the technique:

```sh
grep -n 'NewSchedulingQueue\|backend/queue' pkg/scheduler/scheduler.go
git log --oneline -5 -- pkg/scheduler/backend/queue/
git log --oneline -3 -- pkg/scheduler/internal/queue/
```

:white_check_mark: **Expect:**

- `scheduler.go` imports `backend/queue` and calls `internalqueue.NewSchedulingQueue`. The import alias kept its old name, a fossil of the move.
- Recent commits on the new path.
- On the old path, the move itself as its last commit.

**Why:** the first proves the code is *reached*, the second that it's *maintained*, and the third that the old path isn't.

:warning: **If `git log` prints nothing or errors,** your clone is shallow. Run `git fetch --unshallow` first.

### 4. Find the move itself and read its commit message

```sh
sha=$(git log -1 --format=%h -- pkg/scheduler/internal/queue/)
git log -1 --format='%h %ad %an%n%n%B' --date=short "$sha"
git show --stat "$sha" | head -30
```

:white_check_mark: **Expect:** `8519d3399f10`, dated 2024-08-25, "chore: move the scheduler internal components out of internal dir" (PR #126904, released in v1.32). It moved `internal/cache`, `internal/heap` and `internal/queue` to `backend/`.

**Why:** the reason is package layering, not scheduling. Go forbids importing an `internal` directory from outside its parent, which made those packages hard to use from other repositories. That's the general case: code moves for reasons that have nothing to do with what it does, so a stale path is almost never a sign that the concept changed.

### 5. Record the file inventory, with sizes

You'll read these for the rest of this module, and [the area is explicit](../../strands/source-reading.md#area-3-scheduler) that the big one is reference-only:

```sh
ls -lhS pkg/scheduler/backend/queue/*.go | grep -v _test
```

:white_check_mark: **Expect:** `scheduling_queue.go` largest, at about 58 KB at v1.35.0. Then `active_queue.go`, `backoff_queue.go`, `nominator.go`, `unschedulable_pods.go` and `testing.go`, each a fraction of that.

**Why:** the size distribution is the reading plan. Three small files (active, backoff, unschedulable) carry the model, and the large one is where you look things up.

## Takeaway

> Search for a type, not a path. Code moves for packaging reasons, so a stale link rarely means the concept changed, and three cheap checks tell you which copy is live.

## Write down

- [ ] The live path, the stale path, and the sha.
- [ ] The three checks, with their outputs.
- [ ] The file inventory, with sizes.

## Clean up

Nothing was created. The topology stays.

??? info "Resource notes"
    Reading only. `pair` comes back up (or wakes) for [lab 20](20-watch-a-pod-move.md); nothing here needs it.
