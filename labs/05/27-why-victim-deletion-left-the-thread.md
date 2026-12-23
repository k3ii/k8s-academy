<a id="why-victim-deletion-left-the-thread"></a>
# Deleting the victims used to happen on the one thread that schedules everything

!!! abstract "At a glance"
    **You will learn:** before KEP-4832, the scheduling cycle issued the victims' deletions and waited for the API calls to return. One preemption of several pods stalled **every other pod's scheduling** for several API round trips. Moving the deletions to a goroutine of their own made preemption's cost local to the preemptor. This is [the checklist's third falsifiable claim](../../phases/05-scheduler.md#checklist), and you can prove it from the code without producing the old behaviour.

    **Before you start:** no topology. Reading on [`forge`](../../strands/lab-topologies.md#build-guest), at the v1.35 checkout; `pair` stays up. You need [the serial scheduling cycle](13-why-the-bind-is-async.md), which is why the old design was expensive, and [the preemption you ran](25-priority-and-the-nominated-node.md), which is the operation that moved.

## Why this matters

The scheduler has one scheduling thread. Anything slow on it is paid by every pending pod in the cluster, not just the one that caused it. This lab finds the exact line where preemption stopped charging everyone.

## Steps

### 1. Write the throughput argument first

Read [KEP-4832](../../strands/source-reading.md#area-3-scheduler) for the problem statement. Write the throughput argument in your own words before looking at any code: what did one preemption cost, in units of *other pods not scheduled*?

:white_check_mark: **Expect:** an argument of the form "N victims meant N API deletions on the scheduling thread, and no other pod was scheduled meanwhile".

### 2. Find the asynchronous path and read it

At v1.35 it lives in `preemption.go`. (Later versions move it to an `executor.go` in the same directory.)

```sh
grep -n 'func (ev \*Evaluator) prepareCandidate\|go func\|preempting\|Parallelizer' pkg/scheduler/framework/preemption/preemption.go
```

:white_check_mark: **Expect:** two functions. `prepareCandidate` is the old synchronous path: it deletes every victim in parallel and waits for the API calls, not for the pods to terminate. `prepareCandidateAsync` starts **one goroutine per preemption**, with a fresh context that outlives the scheduling cycle. Inside it, all victims but the last are deleted in parallel through the `Parallelizer`, and then the last one on its own.

### 3. Draw the boundary

Say which part of preemption still runs on the scheduling thread and which part doesn't. The nomination is the pivot. Say which side of the line it falls on, and why it must.

:white_check_mark: **Expect:** the *decision* (finding candidates, choosing victims and the node) on the scheduling thread, and the *deletions* off it. The nomination stays on the scheduling side: `handleSchedulingFailure` records it in memory with `AddNominatedPod` before the cycle ends. Only the API write of `status.nominatedNodeName` can be asynchronous, under `SchedulerAsyncAPICalls`.

**Why:** that's forced, not chosen. Nothing else stops the next pod's cycle from claiming the space, so the scheduler's own view of the nomination must exist before the cycle ends.

### 4. Find the evidence in history

```sh
git log --oneline -8 -- pkg/scheduler/framework/preemption/
git log -1 --format='%B' $(git log --format=%H -1 --grep='async preemption' -- pkg/scheduler/framework/preemption/)
```

:white_check_mark: **Expect:** a history less tidy than the KEP, with the change spread across several commits and a feature gate. The gate is `SchedulerAsyncPreemption`: alpha in 1.32, beta and on by default since 1.33.

**Why:** a claim citing a line behind a gate must name the gate and whether it's on by default at your sha.

### 5. Make the claim falsifiable

Write it as a sentence a hostile reader could check, in this shape: *"in `<file>:<line>`, `<function>` does X, which means a preemption of N victims blocks the scheduling cycle for Y rather than for N API deletions."* Fill in every placeholder from the code, not the KEP.

:white_check_mark: **Expect:** a sentence citing `prepareCandidateAsync` and its `go func()` line, with Y being the time to start a goroutine and record the preemptor.

### 6. Find what stops a double preemption

The change raises a question and doesn't close it. If deletion is asynchronous, what stops the scheduler choosing the *same* victims again, or retrying the same preemptor, before the victims are gone? The answer is in the same package.

```sh
grep -n 'func (ev \*Evaluator) IsPodRunningPreemption\|lastVictimsPendingPreemption\|DeletionTimestamp' pkg/scheduler/framework/preemption/preemption.go
grep -n 'IsPodRunningPreemption' pkg/scheduler/framework/plugins/defaultpreemption/default_preemption.go
```

:white_check_mark: **Expect:** three pieces, not one set of in-flight victims.

- `preempting`, a set of *preemptor* UIDs, plus `lastVictimsPendingPreemption`. `DefaultPreemption`'s `PreEnqueue` checks `IsPodRunningPreemption` and keeps the preemptor out of the queue while its goroutine runs.
- The nominator, which makes other pods' filters count the preemptor on the node.
- Victims that already have a `deletionTimestamp` are skipped, not deleted twice.

**Why:** these have the same shape as [`assume`](11-what-assume-buys.md) and the nomination accounting. Several mechanisms in this phase all solve *"I have decided something the cluster hasn't recorded yet"*. Naming that as one recurring problem, not several details, is what this lab is for.

## Takeaway

> Preemption decides on the scheduling thread and deletes off it. In-memory bookkeeping covers the gap until the cluster catches up.

## Write down

- [ ] The falsifiable claim from step 5, in full.
- [ ] The boundary from step 3.
- [ ] The answer to step 6, with `file:line`.
- [ ] The feature gate's name and its default at your sha.

## Clean up

Nothing created. **The topology stays.**

??? info "Resource notes"
    Reading only. `pair` up and idle; 7.5GB unchanged.
