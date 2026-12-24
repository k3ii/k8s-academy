<a id="the-signals-before-the-code"></a>
# Four signals, eight predictions, written before you open the kubelet

!!! abstract "At a glance"
    **You will build:** a prediction table covering every eviction signal the kubelet observes: what it measures, how hard and soft thresholds behave, and whether there is a grace period. You write it from the design document alone, file it without checking the code, and score it in [lab 12](12-an-eviction-you-configured.md).

    **Before you start:** nothing. No topology is needed; `pair` may stay up. This is the first lab of [module 6.3](../../phases/06-kubelet-node.md#m6-3).

## Why this matters

The code is far easier to read once you have committed to an answer it can contradict. [Lab 11](11-synchronize-and-the-ranking.md) reads `eviction_manager.go` against this table, and lab 12 scores it against a real eviction.

## Steps

### 1. Read the design document

Read `~/src/design-proposals-archive/node/kubelet-eviction.md` (item 10), end to end. It is the document the implementation was written from, and it is still the clearest statement of the model.

:white_check_mark: **Expect:** a signal table, hard and soft thresholds, grace periods, minimum reclaim, a pod ranking, and admission rules. The document has no `pid.available`; that signal came later.

### 2. Fill in the signal table

One row per signal. Fill the `pid.available` row from [the node-pressure eviction page](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/), since the design document predates it.

| Signal | What it measures | Hard threshold behaviour | Soft threshold behaviour | Grace period? |
|---|---|---|---|---|
| `memory.available` | | | | |
| `nodefs.available` | | | | |
| `nodefs.inodesFree` | | | | |
| `imagefs.available` | | | | |
| `pid.available` | | | | |

:white_check_mark: **Expect:** every cell filled, from the documents only.

### 3. Answer four questions in writing

From the same document:

1. Every soft threshold needs a grace period, for every signal, and a hard threshold never has one. So which part of the kubelet acts on a crossed soft threshold **without** waiting for its grace period, and why does it treat memory and disk differently there? [Module 6.3](../../phases/06-kubelet-node.md#m6-3) asks this as its grace-period question. The answer is a property of the resource, not a default someone chose.
2. What does `evictionMinimumReclaim` change about *when the kubelet stops evicting*, as opposed to when it starts?
3. Two pods are over their requests by the same absolute amount and are in the same QoS class. What decides which one goes?
4. Reclaiming disk has a step that reclaiming memory does not. What is it, and why does it change which pods get evicted for `imagefs.available`?

:white_check_mark: **Expect:** four written answers. The document is explicit about ranking and vague about exact numbers. That is the right split: the numbers are per-platform and live in code.

### 4. Predict the defaults

Guess the shipped hard threshold for `memory.available` and for `nodefs.available`, before reading any code.

:white_check_mark: **Expect:** two guesses written down. [Lab 11](11-synchronize-and-the-ranking.md) locates the real ones. Looking for them in a design doc is the mistake this lab lets you make cheaply.

## Takeaway

> Commit to an answer before you read the code, so the code can prove you wrong.

Expect at least one of your four answers to be wrong in a way you can name after lab 12. That is what the table is for.

## Write down

- [ ] The table.
- [ ] The four answers.
- [ ] The two guessed defaults. Keep the file; three later labs score against it.

## Clean up

Nothing to delete. **The topology stays** if you left it up.
