# Labs — Phase 6, kubelet, the node and observability

29 hands-on labs, meant to be done in order. You map the kubelet before reading any of it, then take apart the node one mechanism at a time: PLEG, QoS and the OOM killer, the eviction manager, cgroups v2, and how the node reports itself. The phase ends by reading a real eviction as a time series. The small worker is the instrument here: at 2048MB, eviction, OOMKill and disk pressure are things you can cause on purpose in minutes.

!!! tip "How each lab works"
    Each lab starts with an **At a glance** box that lists what you'll learn and what must already be running, followed by a short **Why this matters**. Next come numbered **steps**. Each step is followed by a collapsed :white_check_mark: **Expect**: run the step, predict the result, then open it to check before moving on, and the key results get a one-line **Why**. Each lab ends with a **Takeaway**, a **Write down** checklist for your notes, and a **Clean up** section.

    Background on why each module exists is in the [Phase 6 reading](../../phases/06-kubelet-node.md). These pages hold only what you type and what you should see.

## What's running when

| Labs | Environment | Inside the guests | Total of the [9.5GB ceiling](../../strands/lab-topologies.md#ceiling) |
|---|---|---|---|
| 1 | none: reading | | |
| 2–7 | [`pair`](../../strands/lab-topologies.md#pair) 5.0GB, built in lab 2 | | 6.5GB with `forge`, 3.0GB to spare |
| 8–24 | `pair` | Chaos Mesh, about 582Mi | 6.5GB |
| 25–28 | `pair` | plus monitoring, about 850Mi, on the control plane | 6.5GB |
| 29 | `pair`, then destroyed | | |

`pair` stays up for 28 labs, the longest run on one cluster in the curriculum. Chaos Mesh ([lab 8](08-chaos-mesh-at-582mi.md)) and the monitoring stack ([lab 25](25-the-stack-that-must-not-be-evicted.md)) are installed once and left, so every later drill starts with its tools in place. `forge` stays at 1536MB and builds nothing: [this phase has no build artifact](../../phases/06-kubelet-node.md).

**The host total never moves.** This phase's pressure is all inside the two nodes. Chaos Mesh tolerates no taints, so it runs on the worker. The monitoring stack is pinned to the control plane's 3072MB, and [lab 25](25-the-stack-that-must-not-be-evicted.md) does that arithmetic in full.

!!! warning "The worker is meant to run out"
    Labs 12, 14, 27 and 28 drive the 2048MB worker into a real eviction. The monitoring stack is pinned to the *other* node so the recorder survives the event it records. [Lab 14](14-evicted-or-oomkilled.md) may make the worker unresponsive; its notes say how to recover without destroying `pair`.

Cleaning up means deleting what the lab created, not tearing down `pair`. Labs that change the kubelet's config put it back in their Clean up. Some labs have special conditions:

- **Labs 1, 10 and 11** create nothing. The prediction table and the comparator pseudocode are the artifacts, and lab 10's predictions are scored in lab 12.
- **Lab 8** is the only Chaos Mesh install. Later phases repeat it as one line of setup from [the chaos strand](../../strands/chaos.md#install).
- **Lab 25** keeps metrics only, with no logs or traces, and shows the arithmetic for why more wouldn't fit.
- **Lab 28** costs disk, not RAM.
- **Labs 22, 23 and 28** use no chaos tooling. `systemctl stop`, `qm stop` and `dd` are more precise than anything a tool would inject, and [the strand says so](../../strands/chaos.md#cannot-express).

## Module 6.1 — The map, and PLEG

Labs 1–5 · [Module reading](../../phases/06-kubelet-node.md#m6-1)

| # | Lab | What it shows |
|---|---|---|
| 1 | [The sub-managers, named before any of them is read](01-the-sub-managers-named.md) | The kubelet has no readable entry point, so the map comes from the SIG's own document first. |
| 2 | [One pod is how many CRI calls](02-one-pod-is-how-many-cri-calls.md) | **Builds `pair`.** The proto is easier than the Go that uses it, and the sandbox stops being a mystery process. |
| 3 | [Relist is one loop, and `Healthy()` is one subtraction](03-relist-and-the-threshold-it-checks.md) | The threshold found in `generic.go`, then watched moving in the kubelet's own metrics. |
| 4 | [`PLEG is not healthy`, produced on a deadline](04-pleg-is-not-healthy.md) | The error names the observer, not the thing that broke. |
| 5 | [What this node actually runs for PLEG](05-what-the-node-actually-runs-for-pleg.md) | Evented or generic, answered from `configz`, and why relist survives either way. |

## Module 6.2 — QoS and the kernel's OOM killer

Labs 6–9 · [Module reading](../../phases/06-kubelet-node.md#m6-2)

| # | Lab | What it shows |
|---|---|---|
| 6 | [Classify five pods from the algorithm](06-three-pods-three-classes.md) | Three of the five are cases people get wrong, including limits-only. |
| 7 | [Compute the number the kernel will use](07-oom-score-adj-from-the-formula.md) | Two Burstable pods, two different scores, both predicted from the formula. |
| 8 | [Install the injector once, and read every capability it asks for](08-chaos-mesh-at-582mi.md) | **Installs Chaos Mesh.** The capability table is the artifact. |
| 9 | [6.C3 — two OOM kills that look the same from `kubectl`](09-6c3-who-killed-the-pod.md) | On cgroup v2 the whole container dies by default. Turn that off and one process dies while the pod looks fine. |

## Module 6.3 — The eviction manager

Labs 10–14 · [Module reading](../../phases/06-kubelet-node.md#m6-3)

| # | Lab | What it shows |
|---|---|---|
| 10 | [Four signals, eight predictions, written before the code](10-the-signals-before-the-code.md) | Answers the source can contradict: the cheapest way into `eviction_manager.go`. |
| 11 | [One function decides who dies](11-synchronize-and-the-ranking.md) | "BestEffort first" is a result of the comparators, not a rule anyone wrote. |
| 12 | [Set the threshold yourself, cross it on purpose](12-an-eviction-you-configured.md) | Every step of `synchronize()` in the log, and an evicted pod left behind to explain itself. |
| 13 | [The kubelet cannot react before its own timer here](13-faster-than-housekeeping.md) | On cgroup v2 the `eventfd` notifier is a stub, so eviction waits for the 10-second poll. Measured, not assumed. |
| 14 | [Evicted or OOMKilled, decided by allocation speed](14-evicted-or-oomkilled.md) | Telling the two apart, from two runs of one pod spec. **May make the worker unresponsive.** |

## Module 6.4 — cgroups v2 and node-allocatable

Labs 15–18 · [Module reading](../../phases/06-kubelet-node.md#m6-4)

| # | Lab | What it shows |
|---|---|---|
| 15 | [Walk from the root cgroup down to one container](15-the-cgroup-tree-under-one-pod.md) | Guaranteed pods have no class directory, and the asymmetry explains itself. |
| 16 | [Write one number and turn an OOMKill into a slowdown](16-throttled-instead-of-killed.md) | `memory.high` is the file Kubernetes doesn't set by default. |
| 17 | [Account for every megabyte](17-where-the-ram-went.md) | The eviction threshold is a permanent tax on schedulable memory, proved by changing it. |
| 18 | [A CPU limit is a quota per period](18-cpu-max-and-the-throttle-counter.md) | The usage graph looks fine while the throttle counter says otherwise. |

## Module 6.5 — The node reports itself

Labs 19–24 · [Module reading](../../phases/06-kubelet-node.md#m6-5)

| # | Lab | What it shows |
|---|---|---|
| 19 | [The pod that will not die](19-the-mirror-pod-that-will-not-die.md) | Three ways to delete a static pod. The API server accepts two of them and nothing changes. |
| 20 | [The node refuses what the scheduler allowed](20-the-node-refuses-what-the-scheduler-allowed.md) | `Pending` and `Failed/OutOfmemory` are the same request refused by different components. |
| 21 | [Two heartbeats, two frequencies](21-two-heartbeats-two-frequencies.md) | The detection delay computed from four settings, before anything is broken. |
| 22 | [6.C2 — the kubelet stops; the pods do not](22-6c2-the-kubelet-stops-the-pods-do-not.md) | The containers keep running, but the Service drops them. `Ready=Unknown`, and a `Terminating` pod that can't terminate. |
| 23 | [6.C1 — the node vanishes](23-6c1-the-node-vanishes.md) | The same as 6.C2 for the first minute, then completely different. The difference is the finding. |
| 24 | [The whole kubelet, as one `select` over eight channels](24-one-hundred-lines-of-select.md) | The only function read from `kubelet.go`, and where the reconcile pattern gets its names. |

## Module 6.6 — Observability

Labs 25–28 · [Module reading](../../phases/06-kubelet-node.md#m6-6)

| # | Lab | What it shows |
|---|---|---|
| 25 | [The stack that must not be evicted](25-the-stack-that-must-not-be-evicted.md) | **Installs monitoring**, pinned to the control plane on purpose, with the memory arithmetic in full. |
| 26 | [node-exporter's number is not the kubelet's number](26-the-metric-is-the-file.md) | The obvious PromQL doesn't predict eviction on the node it's drawn for. |
| 27 | [An eviction as a slope](27-an-eviction-as-a-slope.md) | The graph shows two things the log can't: the approach and the overshoot. |
| 28 | [6.C4 — disk pressure has a preamble](28-6c4-disk-pressure-cascade.md) | The kubelet deletes images before it touches a pod. Memory has no such step. |

## Capstone

Lab 29 · [Module reading](../../phases/06-kubelet-node.md#capstone)

| # | Lab | What it shows |
|---|---|---|
| 29 | [The capstone: a pod dies, a Service stops sending traffic](29-the-capstone-trace.md) | Half the hops cited in source, half observed. **It ends the cluster.** |

Labs 9, 22, 23 and 28 are the phase's [chaos drills](../../phases/06-kubelet-node.md#chaos), 6.C1 to 6.C4. Their titles carry the drill number.
