# Labs — Phase 4, Controllers & reconciliation

34 hands-on labs, meant to be done in order. The whole phase is one shape, repeated: a loop that watches, puts a key on a queue, re-reads the world and writes toward the desired state. You meet that loop three times. First you read it in `sample-controller`. Then you write it by hand. Then you watch kubebuilder generate the wiring around it, which is only worth anything because writing it by hand hurt.

!!! tip "How each lab works"
    Each lab starts with an **At a glance** box that lists what you'll learn and what must already be running, followed by a short **Why this matters**. Next come numbered **steps**. Each step is followed by a collapsed :white_check_mark: **Expect**: run the step, predict the result, then open it to check before moving on, and the key results get a one-line **Why**. Each lab ends with a **Takeaway**, a **Write down** checklist for your notes, and a **Clean up** section.

    Background on why each module exists is in the [Phase 4 reading](../../phases/04-controllers.md). These pages hold only what you type and what you should see.

## What's running when

| Labs | Environment | Notes |
|---|---|---|
| 1–2 | none, plus a clone on [`forge`](../../strands/lab-topologies.md#build-guest) | Reading and drawing. Lab 2's citation is read from a clone on `forge` |
| 3–33 | [`pair`](../../strands/lab-topologies.md#pair): a control plane at `.130` and a worker at `.131` | 5.0GB. Built in lab 3 and kept up until lab 34 |
| 6–7 | `forge` only | Standalone Go probes. The workqueue is an ordinary library and needs no cluster |
| 8–12 | probes on `forge`, against `pair` | |
| 13 | none | A redrawing of lab 1 |
| 34 | `pair`, then destroyed | Lab 34 ends the cluster and the phase |

Steady state is 5.0GB for `pair` plus 1536MB for `forge`: **6.5GB of the [9.5GB ceiling](../../strands/lab-topologies.md#ceiling)**, with 3.0GB to spare. `forge` is never raised. The one tight spot is [lab 16](16-envtest-is-a-real-apiserver.md): `envtest` starts a real `kube-apiserver` and `etcd` on `forge` beside a Go build. The fix is `go test -p 1` and not running anything else at the same time, not more memory.

!!! warning "Clean up after every lab"
    Cleaning up means deleting what the lab created, not tearing down `pair`. Three labs have extra conditions:

    - [Lab 25](25-4c2-a-finalizer-that-never-completes.md) needs the operator deployed *in* the cluster, not `go run` on `forge`. The drill breaks its ClusterRole, and a binary using your admin kubeconfig has nothing to break.
    - Labs [31](31-scaffold-the-same-operator.md)–[33](33-the-diff.md) need artifact 1 scaled to zero. Two operators managing one CRD is [4.C3](30-4c3-two-replicas-no-leader-election.md) by accident.
    - Lab [20](20-flux-is-your-loop-in-production.md) is the ecosystem read. It sits straight after the operator because [the phase says so](../../phases/04-controllers.md#ecosystem), and because a day later it stops being a reality check.

## Module 4.1 — The reconcile principle, and the picture first

Labs 1–5 · [Module reading](../../phases/04-controllers.md#m4-1)

| # | Lab | What it shows |
|---|---|---|
| 1 | [Draw the pipeline before you open any of it](01-draw-it-before-you-read-it.md) | A wrong drawing you keep, so lab 13 has something to correct. |
| 2 | [The line that enqueues a key, and the line that pays for it](02-the-line-that-enqueues-a-key.md) | The phase's first falsifiable claim, answered from `sample-controller` before anything runs. |
| 3 | [The Rosetta Stone, running against a cluster you can break](03-sample-controller-against-a-real-cluster.md) | **Builds `pair`.** The code you read becomes a process with logs you can interrupt. |
| 4 | [One log line per stage, and the order they fire in](04-five-log-lines-five-stages.md) | Five log tags, and the discovery that the counts don't match. |
| 5 | [Two edits: one gets stomped, one survives](05-stomp-it-back.md) | A prediction table that marks the edge of what a controller actually owns. |

## Module 4.2 — The machinery, in reading order

Labs 6–13 · [Module reading](../../phases/04-controllers.md#m4-2)

| # | Lab | What it shows |
|---|---|---|
| 6 | [Add one key a hundred times, count the reconciles](06-the-same-key-a-hundred-times.md) | The dirty and processing sets, predicted from source, then measured in a short probe. |
| 7 | [The gap between retries, measured against the limiter that sets it](07-the-hot-loop-and-the-backoff-that-hides-it.md) | Eight predicted gaps, then the hot loop you get by dropping one call. |
| 8 | [One Pop, one key, several deltas](08-deltas-are-per-key.md) | A reflector and DeltaFIFO wired by hand: the informer taken apart. |
| 9 | [The delete you never saw, delivered anyway](09-force-a-relist.md) | `DeletedFinalStateUnknown`, produced on demand instead of waited for. |
| 10 | [The third layer of a failure you have met twice](10-the-410-under-your-own-informer.md) | The 410-to-relist chain under your own reflector. It's the gate's third condition. |
| 11 | [`HasSynced` is a promise about one moment, not about being current](11-what-hassynced-actually-promises.md) | Three things it doesn't promise, each shown rather than listed. |
| 12 | [4.C4 — a controller with an empty cache concludes nothing should exist](12-4c4-act-before-the-cache-is-synced.md) | Fifty objects deleted with no error. That's why objective 2 exists. |
| 13 | [The same drawing, now with the file names checked](13-the-same-drawing-corrected.md) | Module 4.1's written artifact, scored against lab 1's guesses. |

## Module 4.3 — Build artifact 1: the hand-wired operator

Labs 14–19 · [Module reading](../../phases/04-controllers.md#m4-3)

| # | Lab | What it shows |
|---|---|---|
| 14 | [The API type you write, and the four things generated from it](14-generate-the-clientset.md) | Fixes the `Ensemble` type that the rest of the phase, and Phase 8, point back at. |
| 15 | [Build artifact 1: every moving part wired by hand](15-the-hand-wired-loop.md) | Seven requirements, no framework, and a finalizer that's genuinely needed. |
| 16 | [The gate: four assertions a fake client would pass and a real API server fails you on](16-envtest-is-a-real-apiserver.md) | **The gate for both artifacts**, chosen so the later comparison is fair. |
| 17 | [4.C1 — SIGKILL mid-`syncHandler`, twice, with one flag changed](17-4c1-kill-it-mid-reconcile.md) | Killing the correct version proves nothing. The second version is the proof. |
| 18 | [The error you returned, and the retry that never came](18-forget-to-requeue.md) | Three one-line breakages, each a different kind of silent under-retry. |
| 19 | [Stage 2: the same binary, and a ClusterRole discovered one 403 at a time](19-stage-2-and-the-role-you-write-yourself.md) | A role grown from evidence, including the two verbs nobody predicts. |

## Ecosystem

Lab 20 · [Module reading](../../phases/04-controllers.md#ecosystem)

| # | Lab | What it shows |
|---|---|---|
| 20 | [Someone else's reconcile loop, read the day after you wrote yours](20-flux-is-your-loop-in-production.md) | Seven rows of mapping, and the two additions that close Phase 1's Helm gap. |

## Module 4.4 — Exemplars, owner refs, GC and finalizers

Labs 21–27 · [Module reading](../../phases/04-controllers.md#m4-4)

| # | Lab | What it shows |
|---|---|---|
| 21 | [`manageReplicas`: the subtraction, and the two policies wrapped around it](21-the-diff-is-the-easy-half.md) | Slow start and ranked deletion: the policy that isn't arithmetic. |
| 22 | [Make your own operator over-create, then name the two defences against it](22-expectations-or-over-create.md) | The phase's second falsifiable claim, caused on purpose before it's explained. |
| 23 | [Three things an owner reference will not do for you](23-one-owner-may-be-the-controller.md) | Three rules, three failures, and the reason lab 15 needs its finalizer. |
| 24 | [The same delete, three times, with three different meanings](24-three-propagation-policies.md) | A nine-cell prediction table. Foreground deletion turns out to be your own finalizer dance. |
| 25 | [4.C2 — stuck in `Terminating`, cleared twice, once wrongly](25-4c2-a-finalizer-that-never-completes.md) | The wrong fix and the right one look the same from outside. Only one leaks. |
| 26 | [A namespace that will not go, and the condition that says why](26-a-namespace-stuck-in-terminating.md) | Two causes with opposite repairs, told apart by reading `status.conditions`. |
| 27 | [The garbage collector matches on UID, and it checks before it deletes](27-the-uid-is-the-edge.md) | The GC obeying 4.C4's rule. A satisfying end to module 4.4. |

## Module 4.5 — Leader election

Labs 28–30 · [Module reading](../../phases/04-controllers.md#m4-5)

| # | Lab | What it shows |
|---|---|---|
| 28 | [Two replicas, one Lease, and a failover you can time](28-two-replicas-one-lease.md) | Objective 7's measurement: three configured durations against two measured gaps. |
| 29 | [Why the renew deadline is shorter than the lease, and the window it does not close](29-why-the-renew-deadline-is-shorter.md) | The third falsifiable claim, and what actually stops the second writer. |
| 30 | [4.C3 — two replicas, no lease, and the fight you can measure](30-4c3-two-replicas-no-leader-election.md) | Nothing visibly breaks. The damage is three numbers you have to go and count. |

## Module 4.6 — Build artifact 2: kubebuilder, and the diff

Labs 31–33 · [Module reading](../../phases/04-controllers.md#m4-6)

| # | Lab | What it shows |
|---|---|---|
| 31 | [Scaffold the same operator, and change nothing about the test](31-scaffold-the-same-operator.md) | Build artifact 2, gated by artifact 1's `envtest` file, copied across unchanged. |
| 32 | [The same kill, and where the framework actually helps](32-the-same-kill-a-different-graceful.md) | Identical under SIGKILL. The difference is under SIGTERM, and it isn't correctness. |
| 33 | [The diff: every generated file against the line you wrote by hand](33-the-diff.md) | The capstone artifact the phase can't skip: forty files, three verdicts, one ratio. |

## Capstone

Lab 34 · [Module reading](../../phases/04-controllers.md#capstone)

| # | Lab | What it shows |
|---|---|---|
| 34 | [The capstone: two operators, one proof, four citations](34-the-capstone-writeup.md) | **The phase's write-up.** The no-lost-work transcript, and four citations that have probably moved. It ends the cluster. |
