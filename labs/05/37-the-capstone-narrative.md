<a id="the-capstone-narrative"></a>
# The capstone: a measurement and a story, both with citations that survive a hostile reader

!!! abstract "At a glance"
    **You will build:** [the phase's capstone](../../phases/05-scheduler.md#capstone), in two parts written as one document. Part one is the plugin's placement measurement under contention. Part two is one preemption, narrated from the pod's arrival to its bind. Every `file:line` is re-derived live at a recorded sha.

    **Before you start:** [`workhorse`](../../strands/lab-topologies.md#workhorse), for the last time; it's destroyed at the end of this lab. Everything rests on this, but three things carry it: [the contended distributions](34-placement-that-differs-measurably.md), [the drill transcript](35-5c2-preemption-with-real-victims.md), and [the queue archaeology](18-find-the-queue-yourself.md). The last is what makes one of the required citations a test rather than a formality.

## Why this matters

This document replaces the module write-downs as the phase's deliverable, and [P6](../../phases/06-kubelet-node.md) starts from it. A citation that a hostile reader can check, and that you re-derived today, is worth more than one copied from notes. The narrative has to be *true in order*, which is harder than a table.

## Steps

### 1. Re-derive every citation, live, at one sha

Not from your notes. From the tree, now, on `forge`:

```sh
ssh zain@10.10.10.125
cd ~/src/kubernetes && git rev-parse --short HEAD
```

Then, for each of the four required citations, produce the line and its number in one command whose output you paste:

```sh
grep -n 'ScorePlugin interface' staging/src/k8s.io/kube-scheduler/framework/interface.go
grep -n 'assume(\|func (sched \*Scheduler) assume\|go func()' pkg/scheduler/schedule_one.go
grep -n 'func .*SelectVictimsOnNode' pkg/scheduler/framework/plugins/defaultpreemption/default_preemption.go
grep -rn 'movePodsToActiveOrBackoffQueue\|func (p \*PriorityQueue) Pop' pkg/scheduler/backend/queue/
```

:white_check_mark: **Expect:**

- One sha, and one line with a number for each grep.
- At least one line number, and possibly one path, differs from what you first wrote down.

**Why:** in 1.35 the plugin interfaces live in the `k8s.io/kube-scheduler` staging module, not `pkg/scheduler/framework/`, and the victim selector is the exported `SelectVictimsOnNode`. Say in the document what moved, rather than quietly using the new number. A citation to `internal/queue/` is [an automatic fail](../../phases/05-scheduler.md#capstone): it's the one mistake a reader can check without leaving their chair.

### 2. Write part one: the measurement

Write it as a claim with numbers, not a description. It needs:

- the workload and the two profiles;
- the per-node counts at both weights, and the number of runs;
- the sentence that would be false if the plugin did nothing;
- the weight at which your plugin stops winning.

:white_check_mark: **Expect:** a table and a claim, including the unfavourable weight.

**Why:** a measurement that only reports the favourable configuration is advocacy.

### 3. Write part two: the narrative

Tell one preemption as a sequence with timestamps. Answer all four of the capstone's questions, in order:

1. When did the preemptor enter the unschedulable set?
2. **Which event flushed it, and which plugin's hint allowed that flush?**
3. Which node was it nominated onto, which victims were selected there, and why?
4. When did it reach the active queue and get bound?

The hint question is the one people skip. Answer it from the metric labels, as in [lab 23](23-the-hint-that-decides-a-retry.md), and say explicitly whether the flush was event-driven or the periodic net.

:white_check_mark: **Expect:** four timestamped answers. This part is harder to write than part one.

:warning: **If your notes can't establish whether the nomination preceded the victims' deletion**, say so. A gap named is worth more than a sequence assumed, and [the drill](35-5c2-preemption-with-real-victims.md) is repeatable if you want the timestamps badly enough.

### 4. Take the gate honestly

[Its three conditions](../../phases/05-scheduler.md#gate) aren't a summary of this document. The first is about whether scheduling still feels like magic. Answer it in one paragraph that names the specific thing your 200-line scheduler skips.

:white_check_mark: **Expect:** a paragraph that names `assume` and the cache, and describes the failure you produced with your own hands in [lab 11](11-what-assume-buys.md), not what the mechanism is for.

**Why:** the gate's first condition decides whether the phase is finished.

### 5. Add the negative results

They're the phase's most defensible findings, and no other section holds them:

- the knob that [couldn't be moved on real hardware](16-the-knob-that-cannot-move-here.md), with the arithmetic that proves it;
- the largest synthetic workload [`forge` could actually run](17-a-hundred-nodes-that-do-not-exist.md).

:white_check_mark: **Expect:** two short sections, each with a number.

### 6. Attach the diagnostic table

Take it from [5.C3](36-5c3-a-spread-nobody-can-satisfy.md). It's the part of this document you'll re-read.

:white_check_mark: **Expect:** the table, with message shape, plugin, meaning and smallest fix per row.

## Takeaway

> The scheduler decided *where*. The kubelet is what makes the decision real, and that's [P6](../../phases/06-kubelet-node.md).

## Write down

- [ ] The document. It replaces the module write-downs as the phase's deliverable.

## Clean up

**The phase ends, and this is the aggressive one.** Commit the document from `forge`:

```sh
ssh zain@10.10.10.125 'cd ~/src/k8s-academy && git add -A && git commit -m "P5 capstone" && git push'
```

Then `just tofu labs destroy`, [the standard way](../../strands/lab-topologies.md#teardown). **The topology goes**, and with it the `metrics-reader` ServiceAccount from [lab 35](35-5c2-preemption-with-real-victims.md).

Confirm the phase left nothing behind. Two of these outlive a topology destroy, and one would silently break [P6](../../phases/06-kubelet-node.md):

```sh
ssh hopper 'qm list'                                    # forge running at 1536MB, no lab guests left
ssh zain@10.10.10.125 'free -m; df -h /'                # the revert held, and the disk came back
curl -s http://forge.lab:5000/v2/_catalog                # both images kept, deliberately
```

:white_check_mark: **Expect:** no `workhorse` guests, `forge` at 1536MB, and both images in the catalog.

Keep the images. They cost megabytes, and re-creating them costs a resize, a provision and a link. **`forge` must be at 1536MB when P6 begins.** [That was the promise made when it went up](07-fifteen-thirty-six-will-not-link-a-scheduler.md), and this is where it's kept.

??? info "Resource notes"
    The writing needs no cluster, and the citation re-derivation needs only `forge`. Keep `workhorse` up only while step 3 still has gaps to fill, and destroy it as soon as it doesn't. It's 7.0GB held for a document.
