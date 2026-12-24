<a id="the-smallest-plugin-that-exists"></a>
# A `Filter` plugin is two methods and a string

!!! abstract "At a glance"
    **You will learn:** the smallest scheduler plugins in the tree are under a hundred lines, licence header included. What makes one a plugin isn't a base class, a registration annotation or a lifecycle. It satisfies an interface and appears in a map.

    **Before you start:** no topology. You need [the default set from lab 4](04-what-actually-runs-by-default.md).

## Why this matters

Lab 4 gave you the list of what runs. This is the shape of one of them, and it's the shape [build artifact 2](28-the-out-of-tree-plugin.md) must reproduce from outside the tree. The rejection strings you collect here are what [lab 6](06-three-rejections-three-plugins.md) produces on a live cluster.

## Steps

All commands run in `~/src/kubernetes`.

### 1. Read the three tiny filters

They are [item 7 of the area](../../strands/source-reading.md#area-3-scheduler). The point of assigning three is that the third one is boring.

```sh
wc -l pkg/scheduler/framework/plugins/nodename/*.go \
      pkg/scheduler/framework/plugins/nodeunschedulable/*.go \
      pkg/scheduler/framework/plugins/tainttoleration/*.go | grep -v _test
cat pkg/scheduler/framework/plugins/nodeunschedulable/node_unschedulable.go
```

Read all three end to end.

:white_check_mark: **Expect:** three files of roughly 100, 165 and 245 lines. `node_name.go` is the smallest. Besides the struct, `Name()` and a one-line `Filter`, it carries `EventsToRegister` (for the queue) and `SignPod` (for batching). `taint_toleration.go` is the largest because it also scores.

### 2. Describe each plugin

For each, write down four things: the `Name()` string, the interfaces it satisfies, the exact condition under which it refuses, and **which refusal code** it uses.

:white_check_mark: **Expect:** all three refuse with `UnschedulableAndUnresolvable`.

**Why:** that code tells `PostFilter` that preemption can't help. Evicting pods from a node won't change its name, uncordon it or remove its taint, so the scheduler shouldn't try. Write one sentence on why that's the right choice for each.

### 3. Find each rejection message

Find the human-readable string each one produces, not the code:

```sh
grep -rn 'ErrReason\|NewStatus(fwk\.' pkg/scheduler/framework/plugins/nodename/ \
  pkg/scheduler/framework/plugins/nodeunschedulable/ pkg/scheduler/framework/plugins/tainttoleration/ | grep -v _test
```

:white_check_mark: **Expect:** each `Filter`'s `NewStatus` line with its message:

- `nodename`: `node(s) didn't match the requested node name`
- `nodeunschedulable`: `node(s) were unschedulable`
- `tainttoleration`: `node(s) had untolerated taint(s)`

:warning: **Read the `NewStatus` line, not the constant.** `tainttoleration` still declares `ErrReasonNotMatch` (*"had taints that the pod didn't tolerate"*), but its `Filter` returns a literal string instead, and nothing in the scheduler uses the constant. The literal is what a pod's event will say.

### 4. Answer the scoring question

What would you have to add to `node_name.go` to make it also score nodes? Don't write it. Name the interface and its method signatures. `taint_toleration.go` already does this, so you can check your answer there.

:white_check_mark: **Expect:** `fwk.ScorePlugin`: `Score(ctx context.Context, state fwk.CycleState, p *v1.Pod, nodeInfo fwk.NodeInfo) (int64, *fwk.Status)` plus `ScoreExtensions() fwk.ScoreExtensions`.

## Takeaway

> A plugin is a type that satisfies an interface and has a name in the registry. Nothing else makes it one.

## Write down

- [ ] The four-item description of each plugin.
- [ ] The three rejection strings, verbatim.
- [ ] The one-line answer to the scoring question.

??? question "Check yourself"
    A plugin refuses a node with `Unschedulable` when it should have used `UnschedulableAndUnresolvable`. What does the scheduler waste?

    ??? success "Answer"
        A preemption attempt. `DefaultPreemption` considers that node as a candidate and simulates evicting pods from it, though no eviction could make the pod fit there.

## Clean up

Nothing created. No topology to release; [the next lab provisions one](06-three-rejections-three-plugins.md).

??? info "Resource notes"
    Reading only. This is the last lab before the phase's first cluster.
