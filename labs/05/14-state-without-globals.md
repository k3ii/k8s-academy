<a id="state-without-globals"></a>
# Why a plugin cannot keep its own state in a package variable

!!! abstract "At a glance"
    **You will learn:** a plugin that computes something expensive at `PreFilter` and stashes it in a struct field or a package variable isn't just bad style. It's wrong, for two reasons: one plugin instance serves every pod, and the binding cycle for one pod runs while the scheduling cycle for the next is in progress. `CycleState` is the only correct place for that value.

    **Before you start:** no topology. This is reading on [`forge`](../../strands/lab-topologies.md#build-guest); `pair` stays up and idle. You've measured [the overlap](13-why-the-bind-is-async.md), which is one of the two reasons, and have [the extension-point table](02-eleven-points-and-what-an-error-does.md), where the other becomes obvious.

## Why this matters

The module asks why plugin state lives in `CycleState`. This lab answers it as a defect report, not a rule: the exact wrong placement a package variable causes. When you write [your own plugin](28-the-out-of-tree-plugin.md), this is the mistake you're most likely to make.

## Steps

### 1. Read `cycle_state.go` in full

It's small. In 1.35 the concrete type is in `pkg/scheduler/framework/`; the `CycleState` and `StateData` interfaces plugins code against are in the staging module `k8s.io/kube-scheduler/framework`:

```sh
wc -l pkg/scheduler/framework/cycle_state.go
grep -n 'type CycleState\|func NewCycleState\|func (c \*CycleState) Read\|Write\|Clone' pkg/scheduler/framework/cycle_state.go
grep -n 'type StateData\|Clone() StateData\|type CycleState' staging/src/k8s.io/kube-scheduler/framework/cycle_state.go
```

:white_check_mark: **Expect:** about 130 lines. `CycleState` is a `sync.Map` keyed by `StateKey`, with `Read`, `Write`, `Delete` and `Clone`. Every `StateData` value must implement `Clone()`.

### 2. Establish the `CycleState` lifetime

Find where one is created, and confirm from the call site how many pods it serves:

```sh
grep -n 'NewCycleState\|cycleState' pkg/scheduler/schedule_one.go | head
```

:white_check_mark: **Expect:** `state := framework.NewCycleState()` in `ScheduleOne`, once per call. One `CycleState` per scheduling attempt, and that same `state` is passed to the binding cycle's goroutine.

### 3. Establish the plugin lifetime

Find where plugins are constructed, and confirm how many times per pod that happens:

```sh
grep -n 'func NewFramework\|pluginsMap\[' pkg/scheduler/framework/runtime/framework.go | head
```

:white_check_mark: **Expect:** plugins are built once in `NewFramework`, per profile, and stored in `pluginsMap`. One plugin instance for the lifetime of the scheduler, serving every pod.

### 4. Read a real user of `CycleState`

`noderesources` is the natural one:

```sh
grep -rn 'CycleState\|preFilterState' pkg/scheduler/framework/plugins/noderesources/fit.go | head -20
```

Write down what's computed once at `PreFilter`, how many times it's read during `Filter`, and what that saves.

:white_check_mark: **Expect:** `PreFilter` computes the pod's resource request into a `preFilterState` and writes it. `Filter` reads it back once per node.

**Why:** on a large cluster that's the difference between parsing a pod's requests once and parsing them five thousand times. Here the correctness argument and the performance argument point the same way, which they usually don't.

### 5. Write the defect report

In three sentences, describe the exact sequence by which a package variable holding "the current pod's resource request" produces a **wrong scheduling decision**: not a crash, not a race-detector warning, but a pod placed on a node that can't hold it. Name which mechanism, from step 2 or step 3, does the damage.

:white_check_mark: **Expect:** three sentences that name the shared plugin instance (step 3) and a value overwritten by the next pod's `PreFilter`, read by a phase that still belongs to the previous pod.

### 6. Find out why `Clone` exists

The state is per pod, so why copy it? Find the callers:

```sh
grep -rn 'state.Clone()' pkg/scheduler/framework/runtime/framework.go pkg/scheduler/framework/preemption/preemption.go
```

:white_check_mark: **Expect:** two callers, both inside the scheduling cycle, not after it:

- `preemption.go`, which clones the state for each candidate node, in parallel, before simulating the removal of victims;
- `framework.go`, in `addGENominatedPods` (called from `RunFilterPluginsWithNominatedPods`), which clones it before adding nominated pods to the picture.

**Why:** both run "what if" filters. They call `AddPod`/`RemovePod` on the `PreFilter` extensions, which change the stored state. The clone lets them change a copy without corrupting the real pod's state. The binding cycle doesn't get a clone; it gets the same `state`. So your `StateData.Clone()` must be a real copy, or a preemption dry run will leak into the real decision.

## Takeaway

> One plugin instance serves every pod, and one `CycleState` serves one attempt. Per-pod state belongs in the second, never in the first.

## Write down

- [ ] The two lifetimes, with `file:line`.
- [ ] The three-sentence defect report from step 5.
- [ ] Your answer to step 6.

## Clean up

Nothing was created. The topology stays.

??? info "Resource notes"
    Reading only. `pair` is up and idle; no change to the 7.5GB.
