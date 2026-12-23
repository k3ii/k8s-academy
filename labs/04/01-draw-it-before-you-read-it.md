<a id="draw-it-before-you-read-it"></a>
# Draw the pipeline before you open any of it

!!! abstract "At a glance"
    **You will build:** a hand-drawn reflector → DeltaFIFO → indexer → workqueue diagram, with a table naming the file you believe implements each stage. **Mark every guess with a question mark.**

    **Before you start:** no topology; this runs wherever you take notes. Answer [module 4.1's](../../phases/04-controllers.md#m4-1) first two reading questions first: the idempotency rule from `controllers.md`, and the `client-go-controller-interaction` diagram.

## Why this matters

You make this drawing from the prose and the picture alone, before reading any source. [Lab 13](13-the-same-drawing-corrected.md) draws it again after the source, and the difference between the two drawings is the point. A wrong drawing you keep is worth more than a right one you copied.

## Steps

### 1. Draw the five boxes

Draw the boxes and the arrows between them, left to right. Start at the API server and end at your reconcile function. Mark the *direction of data* on each arrow. Several of them don't go the way you first expect.

:white_check_mark: **Expect:** five boxes in a row, each arrow labelled with what travels along it.

:warning: **If an arrow carries an object into your handler,** leave it wrong. That arrow is the one most people draw backwards: the worker doesn't receive an object, it goes and asks the indexer. [Lab 2](02-the-line-that-enqueues-a-key.md) shows why.

### 2. Name the file behind each stage

Fill in this table beside the drawing. Guess where you must, and mark the guess:

| Stage | The `client-go` file you believe implements it | Sure? |
|---|---|---|
| The thing that LISTs then WATCHes | | |
| The queue holding what changed | | |
| The thing holding the current objects | | |
| The queue holding keys to work on | | |
| The thing calling your handlers | | |

:white_check_mark: **Expect:** three or four of the five rows carry a question mark.

**Why:** that's the correct outcome, not a failure. The diagram in the `sample-controller` README names the *stages* clearly and the *files* barely at all, so the file column is mostly inference from names you haven't read yet.

### 3. Write the idempotency rule

Write two sentences under the drawing, in your own words:

- the idempotency rule, as `controllers.md` states it;
- why a reconcile that runs twice on the same object must produce the same result as running it once.

:white_check_mark: **Expect:** two sentences you could defend without looking anything up.

## Takeaway

> The worker doesn't receive an object. It receives a key and goes back to the cache to ask.

## Write down

- [ ] The drawing and the table, in `journal/04-controllers.md`, dated.
- [ ] Don't tidy them later. [Lab 13](13-the-same-drawing-corrected.md) needs this exact version to diff against.

## Clean up

Nothing to delete. No topology is up yet; the first one comes up in [lab 3](03-sample-controller-against-a-real-cluster.md).
