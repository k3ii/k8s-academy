<a id="the-same-drawing-corrected"></a>
# The same drawing, now with the file names checked

!!! abstract "At a glance"
    **You will build:** [objective 1's](../../phases/04-controllers.md#objectives) deliverable. It's the reflector → DeltaFIFO → indexer → workqueue diagram, redrawn from memory with the implementing file named at every stage and no question marks left, **plus the diff against [the drawing you made before reading anything](01-draw-it-before-you-read-it.md)**. The diff is the part that matters. The corrected drawing is the easy half.

    **Before you start:** no topology. You've done the whole of module 4.2, [labs 6](06-the-same-key-a-hundred-times.md) to [12](12-4c4-act-before-the-cache-is-synced.md), so every box below is one you've driven by hand. Don't open the source while you draw. Open it afterwards to check.

## Why this matters

[Lab 1](01-draw-it-before-you-read-it.md) recorded what you believed before reading. Since then you've wired each stage yourself. Redrawing from memory shows what stuck, and the diff shows which lab changed your mind. This is [the checklist's](../../phases/04-controllers.md#checklist) 4.1 artifact in its finished form, and [the capstone](../../phases/04-controllers.md#capstone) assumes it exists.

## Steps

### 1. Redraw it from memory

Draw the boxes and arrows again. Then fill the same table, with a third column:

| Stage | File | The thing it does that nothing else does |
|---|---|---|
| LIST then WATCH, forever | | |
| holds what changed | | |
| holds what is | | |
| holds what to work on | | |
| calls your handlers | | |

:white_check_mark: **Expect:** a drawing and a filled table, with no source open.

**Why:** the third column catches a shallow answer. "Holds objects" is true of two of these boxes and tells neither apart.

### 2. Check every entry against the tree

Check every file name against `staging/src/k8s.io/client-go/`, and every claim in column three against a function you can point at.

:white_check_mark: **Expect:** each row has a file and a function name. Two corrections are common in 1.35:

- A shared informer's "holds what changed" queue is `RealFIFO` in `the_real_fifo.go`, not `DeltaFIFO`. The `InOrderInformers` feature has been on by default since 1.33. Your probe used `DeltaFIFO` because you built it by hand.
- "Holds what to work on" is `util/workqueue/`, and in today's `sample-controller` the queue holds `cache.ObjectName` keys (namespace and name), not objects.

### 3. Write the diff

Put the two drawings side by side and write the diff. Don't write "I was wrong about X". Write *what I believed the shape was, and which lab changed it*.

:white_check_mark: **Expect:** most corrections are in the arrows, not the file names. The usual three:

- the store is written by the consumer of the queue, not by the reflector;
- the workqueue holds keys, not objects;
- the handler chain hangs off the informer, not off the queue.

Each has a lab behind it now.

**Why one box deserves its own sentence:** it's the one the factory hides. **Nothing keeps the indexer up to date except the code that pops the queue.** You wired that by hand in [lab 8](08-deltas-are-per-key.md), and it was four lines. In a shared informer those four lines are `HandleDeltas` (or `HandleBatchDeltas`), which call `processDeltas` in `controller.go`. Finding them is what makes the shared informer legible rather than magic.

## Takeaway

> The data flows one way, from reflector to queue to store, and your worker asks the store. Nothing hands your reconcile an object.

## Write down

- [ ] Both drawings and the diff, in `journal/04-controllers.md`.

## Clean up

Nothing to delete. The topology stays up, idle, for [the operator](14-generate-the-clientset.md).

??? info "Resource notes"
    Nothing running. This is the last lab before the build modules, so check `df -h` on [`forge`](../../strands/lab-topologies.md#build-guest) now. The k/k clone, the module cache and everything from here on share 25G.
