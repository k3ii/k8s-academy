<a id="two-cycles-not-one"></a>
# Two cycles, one thread — drawn from memory, then checked

!!! abstract "At a glance"
    **You will build:** the extension-point sequence drawn **from memory**, each point marked as *scheduling cycle* or *binding cycle*, with a one-line reason for the boundary. Then the same drawing corrected against KEP-624 and the source, with the corrections circled.

    **Before you start:** no topology. You need [the table from lab 2](02-eleven-points-and-what-an-error-does.md).

## Why this matters

Draw first, check second. A drawing made with the file open teaches nothing, because the file does the remembering. The boundary between the two cycles is never where people put it. Where it falls, and what the cache does at it, sets up [lab 11](11-what-assume-buys.md), which measures what that mechanism is worth.

## Steps

### 1. Draw the sequence from memory

Close the source. Draw the extension points in order and mark where you think the cycle boundary falls.

:white_check_mark: **Expect:** a drawing you made without looking anything up.

### 2. Read KEP-624

Read [KEP-624](../../strands/source-reading.md#area-3-scheduler), the scheduling framework KEP. It is the design document, so it states the *reason* for the split, which the code can't.

:white_check_mark: **Expect:** the KEP's reason for splitting into two cycles, in your own words.

### 3. Find the boundary in code

It is a `go` statement:

```sh
cd ~/src/kubernetes
grep -n 'go func' pkg/scheduler/schedule_one.go | head
```

Read the comment above the first match, in `ScheduleOne`. Then answer three questions from the code, not from the KEP:

- Which points run **before** that `go`, one pod at a time, with the next pod waiting?
- Which points run **after** it, alongside the *next* pod's scheduling cycle?
- What does the scheduler do to its own cache at the boundary, so the next pod's cycle sees a node that isn't actually running the pod yet?

:white_check_mark: **Expect:** a `go func()` that calls `sched.bindingCycle`, under the comment *"bind the pod to its host asynchronously (we can do this b/c of the assumption step above)"*.

**Why:** the slow part of placing a pod is the API write and anything a plugin has to wait for. Holding the single scheduling thread for that would make the scheduler's rate a function of API latency.

### 4. Circle your mistakes

Circle every place your drawing was wrong. Write one clause per circle saying what you had assumed.

:white_check_mark: **Expect:** the boundary somewhere you didn't draw it, most often one point too early.

**Why:** the cache answer is the interesting one. Something must make the *next* pod's fit calculation count a pod that is decided but not yet written. Without it, the scheduler would put the whole backlog on one node.

## Takeaway

> The scheduling cycle is serial and the binding cycle is not. The cache is what lets the next pod start before the last one is written.

## Write down

- [ ] Both drawings, with the corrections.
- [ ] The name of the function at the cache boundary. Don't write down what it does yet. That is the point of building a scheduler without it first.

## Clean up

Nothing created. No topology to release.

??? info "Resource notes"
    Reading only.
