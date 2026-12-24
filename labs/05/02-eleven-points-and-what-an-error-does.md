<a id="eleven-points-and-what-an-error-does"></a>
# The extension points, and what an error at each one costs

!!! abstract "At a glance"
    **You will build:** one table with a row per scheduler extension point. Each row holds the interface's method signature, what it may return, and **what the scheduler does when a plugin returns each status code there**. This is the phase's first write-down, and every later lab indexes into it.

    **Before you start:** no topology; reading on [`forge`](../../strands/lab-topologies.md#build-guest). You need [the call path from lab 1](01-the-sig-tour-in-call-order.md). The tour tells you where the framework is called from; this tells you what the framework can be told.

## Why this matters

The framework isn't a pipeline of equal hooks. The same status code means different things at different points, and the cost of failing rises as the pod moves down the sequence. [Lab 29](29-a-hard-error-at-reserve.md) is where you pay one of those costs on purpose, and [the checklist](../../phases/05-scheduler.md#checklist) asks for this sequence from memory later.

## Steps

All commands run in `~/src/kubernetes`.

### 1. Open the interfaces file

The plugin interfaces and status codes have moved out of `pkg/scheduler/framework/interface.go` into the staging module `k8s.io/kube-scheduler/framework`, so out-of-tree plugins can import them. The old file now holds only the `Framework` interface and a few helpers.

```sh
ls -l staging/src/k8s.io/kube-scheduler/framework/interface.go pkg/scheduler/framework/interface.go
```

:white_check_mark: **Expect:** two files. The staging one (about 37 KB) is the one you read line by line; it declares every extension point with a doc comment.

### 2. Read the `Code` constants first

Find the status codes before any plugin interface. For each, write what it *means to the caller*, not what it's named.

```sh
F=staging/src/k8s.io/kube-scheduler/framework/interface.go
sed -n '/^const (/,/^)/p' $F | head -60
grep -n 'func (c Code) String\|UnschedulableAndUnresolvable' $F
```

:white_check_mark: **Expect:** seven codes: `Success`, `Error`, `Unschedulable`, `UnschedulableAndUnresolvable`, `Wait`, `Skip`, `Pending`.

**Why:** two of them are refusals. `Unschedulable` lets `PostFilter` (preemption) try to make room. `UnschedulableAndUnresolvable` tells it not to bother, because evicting pods can't fix this node. `Error` is different again: the pod goes back for a quick retry instead of waiting for a cluster change.

### 3. List the plugin interfaces

```sh
grep -n '^type .*Plugin interface' $F
```

:white_check_mark: **Expect:** `Plugin` (the parent), then `PreEnqueue`, `QueueSort`, `PreFilter`, `Filter`, `PostFilter`, `PreScore`, `Score`, `Reserve`, `PreBind`, `PostBind`, `Permit`, `Bind`, and `SignPlugin`.

**Why:** these are the row set of your table, and the authoritative one. A diagram in a blog post isn't. Two rows hide inside others: `NormalizeScore` (through `Score`'s `ScoreExtensions`) and `Unreserve` (on `ReservePlugin`). That makes **thirteen extension points in twelve interfaces**. `SignPlugin` isn't an extension point. It builds a pod signature for batching (KEP-5598), so leave it out of the table and note why.

### 4. Find what an error does at each point

The answer is mostly not in the interfaces file. It is at the call site, in `pkg/scheduler/schedule_one.go` and `pkg/scheduler/framework/runtime/framework.go`. Follow one point at a time:

```sh
grep -n 'RunPreFilterPlugins\|RunFilterPlugins\|RunReservePlugins\|RunPermitPlugins\|RunPreBindPlugins' pkg/scheduler/framework/runtime/framework.go
```

For each `Run*Plugins`, read what it does with a non-`Success` status. Does it stop the cycle, mark the pod unschedulable, run the matching undo, or abort the bind?

:white_check_mark: **Expect:** a `file:line` for each `Run*Plugins` function, and a "what an error does" cell for each row.

### 5. Write a sentence for the three surprising rows

These are the rows that surprise people:

- the point where a rejection means *"try again when the cluster changes"*, versus the point where it means *"never, for this pod, on any node"*;
- the point after which an undo hook must run on **every** plugin that already succeeded, not just the one that failed;
- the point at which the node is already committed to the scheduler's own cache, so a failure must be actively reversed rather than simply abandoned.

:white_check_mark: **Expect:** three sentences, each citing the line that makes it true.

### 6. Note the methods that don't return a plain `*Status`

:white_check_mark: **Expect:**

- `PreFilter` and `PostFilter` return a result alongside the status, `Score` returns an `int64`, and `Permit` returns a timeout.
- `Unreserve` and `PostBind` return nothing at all. They can't fail.

**Why:** `Score`'s number is the subject of [module 5.6](34-placement-that-differs-measurably.md). The two methods with no return value are clean-up and notification hooks, so the framework gives them no way to object.

## Takeaway

> The same status code means different things at different points, and the cost of failing rises down the sequence.

## Write down

- [ ] The table, one row per extension point.
- [ ] The `file:line` of the `Run*Plugins` function behind each "what an error does" answer. The citations make the later recall checkable rather than confident.

## Clean up

Nothing created. No topology to release.

??? info "Resource notes"
    Reading only. No cluster, no build.
