<a id="what-actually-runs-by-default"></a>
# The default plugin set, mapped onto the points it fills

!!! abstract "At a glance"
    **You will build:** your [extension-point table](02-eleven-points-and-what-an-error-does.md) with a second column: which plugins the default profile registers at each point. You take it from the source, not from documentation.

    **Before you start:** no topology; reading on [`forge`](../../strands/lab-topologies.md#build-guest). You need [the table](02-eleven-points-and-what-an-error-does.md) and [the two cycles](03-two-cycles-not-one.md).

## Why this matters

The framework calls whatever is registered, and this is the list of what is. It turns an interface into a running system. It also shows you where `VolumeBinding` sits. [P8](../../phases/08-storage.md) names this phase as its prerequisite so the *shape* is familiar before the storage semantics arrive.

## Steps

All commands run in `~/src/kubernetes`.

### 1. Read the registry

Read `pkg/scheduler/framework/plugins/registry.go`. It is about 4 KB and, as [the area notes](../../strands/source-reading.md#area-3-scheduler), a map from name to constructor and nothing more.

:white_check_mark: **Expect:** about twenty names in `NewInTreeRegistry`. This answers "what exists", not "what runs".

### 2. Find the default profile

"What runs" is the default profile:

```sh
grep -rn 'func getDefaultPlugins\|PluginSet{' pkg/scheduler/apis/config/v1/default_plugins.go | head -20
sed -n '/func getDefaultPlugins/,/^}/p' pkg/scheduler/apis/config/v1/default_plugins.go
sed -n '/func applyFeatureGates/,/^}/p' pkg/scheduler/apis/config/v1/default_plugins.go
```

:white_check_mark: **Expect:** one `MultiPoint` list of eighteen plugins, some with a `Weight`. `applyFeatureGates` adds `DynamicResources` before `DefaultPreemption` (its gate is on by default), and adds two more only behind alpha gates that are off.

**Why:** the profile doesn't list plugins per point. `MultiPoint` means *register this plugin at every extension point it implements*. So the per-point column has to come from the plugins themselves.

### 3. Find the points each plugin implements

Each plugin asserts its interfaces at compile time with a `var _ fwk.XPlugin = &X{}` line:

```sh
grep -rn 'fwk\.[A-Za-z]*Plugin *= ' pkg/scheduler/framework/plugins --include='*.go' | grep -v _test.go
```

Fill the column for the plugins in the default profile. Write a plugin in every row where it appears, because that repetition is the finding. Skip `SignPlugin` lines; [lab 2](02-eleven-points-and-what-an-error-does.md) explains why.

:white_check_mark: **Expect:** a completed table. `PrioritySort` (in the `queuesort` package) is the only `QueueSort`, `DefaultBinder` the only `Bind`, and `Filter` the most crowded row.

### 4. Count

Count the *distinct* plugins in the default profile, and the *registrations* across all points.

:white_check_mark: **Expect:** nineteen plugins and about fifty registrations, more than twice as many. Count `Reserve`/`Unreserve` as one.

### 5. Look at the plugins with the most points

Several plugins sit at four points (`PreFilter`, `Filter`, `PreScore`, `Score`). Only two go further: **`VolumeBinding`** and `DynamicResources`. For each, write down its points and a one-clause guess at why one concern needs to touch the cycle that many times. Note where `VolumeBinding` appears and move on. What it does there is [P8's subject](../../phases/08-storage.md).

:white_check_mark: **Expect:** both reach `Reserve` and `PreBind`.

**Why:** they must reserve something during the scheduling cycle, then finish or release it during the binding cycle. It's the same structural pattern whatever the resource is.

### 6. Find a plugin that just returns `Skip`

:white_check_mark: **Expect:** at least one `PreFilter` that returns `Skip` when the pod doesn't use its feature. `NodeAffinity` does it for a pod with no affinity and no node selector.

**Why:** a plugin that declines cheaply at an early point is how the framework avoids paying for machinery a given pod doesn't need. `Skip` at `PreFilter` also skips that plugin's `Filter`.

## Takeaway

> The default profile is one list, and each plugin lands at every point it implements. A plugin that reaches the binding cycle is reserving something it must later release.

## Write down

- [ ] The completed table.
- [ ] The two counts.
- [ ] The plugins that reach the binding cycle, one line each.

## Clean up

Nothing created. No topology to release.

??? info "Resource notes"
    Reading only.
