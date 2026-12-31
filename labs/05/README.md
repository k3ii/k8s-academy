# Labs — Phase 5, Scheduler

37 hands-on labs, meant to be done in order. You read the scheduling framework as a table of contents, write a scheduler with no framework in it, then follow one pod through the real one: the scheduling cycle, the queue, preemption, and a scoring plugin built outside the tree. It's the one phase whose lab splits in two, and the one phase that changes the lab's own hardware.

!!! tip "How each lab works"
    Each lab starts with an **At a glance** box that lists what you'll learn and what must already be running, followed by a short **Why this matters**. Next come numbered **steps**. Each step is followed by a collapsed :white_check_mark: **Expect**: run the step, predict the result, then open it to check before moving on, and the key results get a one-line **Why**. Each lab ends with a **Takeaway**, a **Write down** checklist for your notes, and a **Clean up** section.

    Background on why each module exists is in the [Phase 5 reading](../../phases/05-scheduler.md). These pages hold only what you type and what you should see.

## What's running when

| Labs | Environment | `forge` | Total of the [9.5GB ceiling](../../strands/lab-topologies.md#ceiling) |
|---|---|---|---|
| 1–5 | [`forge`](../../strands/lab-topologies.md#build-guest) only: reading | 1536MB | 1.5GB |
| 6 | [`pair`](../../strands/lab-topologies.md#pair) 5.0GB, built here | 1536MB | 6.5GB, 3.0GB to spare |
| 7–32 | `pair` 5.0GB | **2560MB** | 7.5GB, 2.0GB to spare |
| 33 | `pair` destroyed, `forge` shrunk, [`workhorse`](../../strands/lab-topologies.md#workhorse) built | back to 1536MB | |
| 34–37 | `workhorse` 7.0GB, three nodes | 1536MB | **8.5GB, 1.0GB to spare** |

**`forge` changes size twice, and both changes are labs.** [Lab 7](07-fifteen-thirty-six-will-not-link-a-scheduler.md) raises it to 2560MB by producing the OOM kill that justifies it. [Lab 33](33-forge-back-down-and-workhorse-up.md) puts it back before `workhorse` comes up. This is [the split the build strand specifies](../../strands/build-mechanics.md#p5-split), and it isn't optional in either direction.

!!! warning "Nothing compiles once `workhorse` is up"
    `workhorse` plus a 2560MB `forge` is 9.5GB, with no margin at all. The plugin image is built in [lab 28](28-the-out-of-tree-plugin.md), pushed to the registry, and only *run* on `workhorse`.

!!! warning "Disk is tighter than RAM in this phase"
    Two Kubernetes-sized module graphs build up on `forge` across modules 5.2 to 5.5. That's why `go clean -modcache` and `docker system prune` are steps in [lab 33](33-forge-back-down-and-workhorse-up.md), not advice.

Cleaning up after each lab means deleting what the lab created, not tearing down the cluster. Some labs have special conditions:

- **Labs 1–5, 14, 18, 19 and 27** are reading and writing only. Several run while `pair` is up and idle.
- **Lab 6** swaps the module's planned custom `Filter` plugin for three stock plugins that give the same result. The lab says why.
- **Lab 16** can't be demonstrated on any topology this lab can build. The arithmetic proves it, rather than a demo failing to.
- **Lab 17** needs `pair` down or idle. The scheduler performance harness runs an API server, etcd and a scheduler in one process on `forge`, and finding where it dies is part of the lab.
- **Labs 25 and 26** run preemption on two nodes on purpose, to isolate the mechanism and how a PDB steers it. Choosing among victims is [5.C2](35-5c2-preemption-with-real-victims.md), on three nodes.

## Module 5.1 — The framework as a table of contents

Labs 1–6 · [Module reading](../../phases/05-scheduler.md#m5-1)

| # | Lab | What it shows |
|---|---|---|
| 1 | [The tour the SIG wrote, read with the source open](01-the-sig-tour-in-call-order.md) | The call path, built from the guided tour SIG Scheduling says to read first. |
| 2 | [The extension points, and what an error at each one costs](02-eleven-points-and-what-an-error-does.md) | The table every later lab points back to. The cost of failing rises as you go down it. |
| 3 | [Two cycles, one thread](03-two-cycles-not-one.md) | Drawn from memory before the KEP corrects it. The boundary is never where people put it. |
| 4 | [The default plugin set, mapped onto the points it fills](04-what-actually-runs-by-default.md) | Which plugin fills which point, and where `VolumeBinding` sits, for Phase 8 to pick up. |
| 5 | [A `Filter` plugin is two methods and a string](05-the-smallest-plugin-that-exists.md) | The shape build artifact 2 must reproduce from outside the tree. |
| 6 | [Three ways to make every node refuse](06-three-rejections-three-plugins.md) | **Builds `pair`.** The event message is the thread 5.C1 pulls. |

## Module 5.2 — Build artifact 1: the from-scratch scheduler

Labs 7–11 · [Module reading](../../phases/05-scheduler.md#m5-2)

| # | Lab | What it shows |
|---|---|---|
| 7 | [The OOM you were promised, produced on purpose](07-fifteen-thirty-six-will-not-link-a-scheduler.md) | **Raises `forge` to 2560MB.** The hardware change as steps, with the revert named ahead. |
| 8 | [Scheduling, minus the scheduler: one POST](08-bind-a-pod-with-one-post.md) | Takes the mystery out of the next lab, and produces the 409 that 5.C4 depends on. |
| 9 | [Build artifact 1: a scheduler with no framework in it](09-two-hundred-lines-that-schedule.md) | The phase's centre. Every module after it asks what the real one does that this doesn't. |
| 10 | [5.C4 — two schedulers, one pod](10-5c4-two-schedulers-one-pod.md) | The race and the recovery in one drill. The API server is the only referee. |
| 11 | [The node that fits ten times because the cache has not caught up](11-what-assume-buys.md) | `assume` is a correctness mechanism that looks like a performance one. |

## Module 5.3 — The real scheduling cycle

Labs 12–17 · [Module reading](../../phases/05-scheduler.md#m5-3)

| # | Lab | What it shows |
|---|---|---|
| 12 | [One pod, at `-v=10`, mapped onto `schedule_one.go`](12-one-pod-through-schedule-one.md) | The only sane way into a very large file: enter it from a log line. |
| 13 | [Pod B is scheduled while pod A is still being bound](13-why-the-bind-is-async.md) | The overlap, measured from timestamps in one log. |
| 14 | [Why a plugin cannot keep state in a package variable](14-state-without-globals.md) | Written as a defect report, not a rule: the wrong placement it causes. |
| 15 | [`Insufficient cpu` — the exact line that writes it, and what it counted](15-the-line-that-writes-insufficient-cpu.md) | A node 100% scheduled and 3% busy. The scheduler keeps the books on promises. |
| 16 | [The knob that cannot move here](16-the-knob-that-cannot-move-here.md) | The phase's footprint flag, and where the real scheduler first gets a config file. |
| 17 | [Above the floor at last: a hundred nodes that do not exist](17-a-hundred-nodes-that-do-not-exist.md) | The smallest change that makes lab 16 measurable: upstream's own harness, no VMs. |

## Module 5.4 — The queue

Labs 18–24 · [Module reading](../../phases/05-scheduler.md#m5-4)

| # | Lab | What it shows |
|---|---|---|
| 18 | [The archaeology case: the path that no longer exists](18-find-the-queue-yourself.md) | **The gate's third condition.** The technique matters more than the answer. |
| 19 | [The queue state machine, written before any code is opened](19-three-queues-and-two-exits.md) | Two ways out of `unschedulablePods`, three orders of magnitude apart. |
| 20 | [A pod moving between queues, timed](20-watch-a-pod-move.md) | The five-minute wait is the point: the flush is a safety net, not the mechanism. |
| 21 | [Attempt 1, 3 and 6: the gaps double until they stop](21-the-backoff-you-can-time.md) | And a scheduler restart resets everyone's backoff, which is a real operational lever. |
| 22 | [5.C1 — fifty pods that will not schedule](22-5c1-an-unschedulable-backlog.md) | A cause drawn blind, diagnosed against a clock from events and metrics alone. |
| 23 | [Ten cluster changes, one retry](23-the-hint-that-decides-a-retry.md) | The event arrived and the hint turned it down: two states the counter can tell apart. |
| 24 | [`SchedulingGated` — a pod the scheduler declines to look at](24-a-pod-that-is-never-considered.md) | The one pending state with no event at all, and a one-way door in the API. |

## Module 5.5 — Preemption, and build artifact 2

Labs 25–32 · [Module reading](../../phases/05-scheduler.md#m5-5)

| # | Lab | What it shows |
|---|---|---|
| 25 | [The preemptor gets a claim, not the node](25-priority-and-the-nominated-node.md) | Preemption is one extension point plus a field. |
| 26 | [A PodDisruptionBudget that steers preemption but cannot stop it](26-selectvictimsonnode-and-a-pdb-that-forbids.md) | A budget at zero, and a pod it covers preempted anyway. A PDB is a preference here, not a guarantee. |
| 27 | [Why victim deletion left the scheduling thread](27-why-victim-deletion-left-the-thread.md) | The checklist's third falsifiable claim, proved without bringing back the old behaviour. |
| 28 | [Build artifact 2: a scoring plugin in a scheduler you own](28-the-out-of-tree-plugin.md) | The last thing in the phase that compiles, and the image module 5.6 needs. |
| 29 | [Failing after the decision costs more than failing before it](29-a-hard-error-at-reserve.md) | Measured in extension-point counters. The diagnostics get worse as you go down. |
| 30 | [Stage 2, shape one: a Deployment nobody privileged](30-a-second-scheduler-by-schedulername.md) | A ClusterRole derived from your own API calls, and why the real scheduler is a static pod. |
| 31 | [Stage 2, shape two: one process, two scheduler names](31-a-profile-not-a-binary.md) | Two profiles share one cache. Two schedulers can't. |
| 32 | [Both artifacts, two replicas each, one lease](32-the-lease-changes-hands.md) | What leader election buys a scheduler when the API already prevents double binds. |

## The hardware revert

Lab 33

| # | Lab | What it shows |
|---|---|---|
| 33 | [The revert: 2560MB back to 1536MB](33-forge-back-down-and-workhorse-up.md) | **Destroys `pair` and builds `workhorse`.** The arithmetic first, then the teardown, the disk, the resize and the third node. |

## Module 5.6 — Scoring and preemption at scale

Labs 34–36 · [Module reading](../../phases/05-scheduler.md#m5-6)

| # | Lab | What it shows |
|---|---|---|
| 34 | [The same workload, two profiles, two distributions](34-placement-that-differs-measurably.md) | A scoring plugin doesn't decide placement; it bids for it. **Capstone part one.** |
| 35 | [5.C2 — which pod died, on which node, and why that one](35-5c2-preemption-with-real-victims.md) | Real scarcity, real victims, predicted in advance. **Capstone part two.** |
| 36 | [5.C3 — unschedulable for a reason that is not scarcity](36-5c3-a-spread-nobody-can-satisfy.md) | Four messages in one diagnostic table: the phase's most portable artifact. |

## Capstone

Lab 37 · [Module reading](../../phases/05-scheduler.md#capstone)

| # | Lab | What it shows |
|---|---|---|
| 37 | [The capstone: a measurement and a story](37-the-capstone-narrative.md) | Graded on citations re-derived live, and on the gate answered honestly. |
