<a id="the-out-of-tree-plugin"></a>
# Build artifact 2: a scoring plugin compiled into a scheduler you own

!!! abstract "At a glance"
    **You will build:** `build/05-plugin/`, an out-of-tree scheduler plugin built the way `kubernetes-sigs/scheduler-plugins` builds its own. The result is a `kube-scheduler` binary with your `Score` plugin linked in, published as an image in [the `forge` registry](../../strands/build-mechanics.md#registry). This is the **last thing in this phase that compiles anything**: [module 5.6 only runs images](33-forge-back-down-and-workhorse-up.md).

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with [`forge` at 2560MB](07-fifteen-thirty-six-will-not-link-a-scheduler.md). Without the resize, this lab is an OOM kill. You need [the plugin shape](05-the-smallest-plugin-that-exists.md) for the interface and [`CycleState`](14-state-without-globals.md) for where a `PreScore` result may live. The plugin is *built* and run as stage 1 here; [it runs at scale](34-placement-that-differs-measurably.md) on another cluster, from the registry.

    **Keep it running:** the image in the registry. Labs 29 to 37 use it, and nothing after lab 32 can rebuild it.

## Why this matters

Module 5.1 showed you that a plugin is a few methods and a name. Here you prove the in-tree plugins have no special privilege: yours is compiled outside the tree, registered with one option, and configured through the same `KubeSchedulerConfiguration` as the defaults. The image you push is what modules 5.5 and 5.6 deploy, run at scale and measure.

## Build

```
build/05-plugin/
  go.mod                     requires k8s.io/kubernetes v1.35.x, plus a replace block (see below)
  cmd/scheduler/main.go      app.NewSchedulerCommand(app.WithPlugin(concentrate.Name, concentrate.New))
  pkg/concentrate/
    plugin.go                the struct, Name(), New(), and the Score/NormalizeScore methods
    args.go                  the plugin's own configuration type, and its defaults
  Dockerfile
```

**The `go.mod` needs a `replace` block.** `k8s.io/kubernetes` requires its staging modules (`k8s.io/api`, `k8s.io/client-go`, `k8s.io/kube-scheduler` and the rest) at `v0.0.0`, and resolves them from `./staging` inside its own tree. Outside the tree, add one `replace k8s.io/<module> => k8s.io/<module> v0.35.x` per staging module, at the same patch level as `k8s.io/kubernetes v1.35.x`. Copy the block from the `go.mod` of the `scheduler-plugins` release that targets 1.35, and change the versions.

**Where the types live in 1.35.** `app` is `k8s.io/kubernetes/cmd/kube-scheduler/app`. The plugin interfaces (`Plugin`, `ScorePlugin`, `ScoreExtensions`, `FilterPlugin`, `ReservePlugin`, `CycleState`, `NodeInfo`, `Status`) are in `k8s.io/kube-scheduler/framework`, not in `k8s.io/kubernetes/pkg/scheduler/framework`. Your factory must match `runtime.PluginFactory` from `k8s.io/kubernetes/pkg/scheduler/framework/runtime`:

```go
func New(ctx context.Context, obj runtime.Object, h fwk.Handle) (fwk.Plugin, error)
```

Here `fwk` is `k8s.io/kube-scheduler/framework`, and `obj` carries your `pluginConfig` args.

What it must satisfy:

1. **A `Score` plugin, not a `Filter` one.** A filter changes whether a pod can be placed. A score changes *where*, and "where" is what [module 5.6](34-placement-that-differs-measurably.md) can measure across three nodes. Implement `ScorePlugin`, and implement `ScoreExtensions` so the raw scores are normalised onto 0–100. A plugin that returns small raw scores is silently outweighed by every other plugin in the profile, which is the most common way a first plugin appears to do nothing. A score outside 0–100 after normalising is an error that fails the pod.
2. **A rule whose effect is unmistakable.** Score a node by **how many pods carrying the incoming pod's own workload label already run on it**, and score *higher* for more. That is the deliberate inverse of what the default profile does, so the difference is visible with ten pods rather than requiring statistics. Take the label key from the plugin's own arguments, defaulting to `app`.
3. **Configuration through `KubeSchedulerConfiguration`.** The plugin's arguments arrive as a `pluginConfig` entry. Decode them into your `args.go` type with `frameworkruntime.DecodeInto(obj, &args)`. Wiring this now is what makes [lab 31](31-a-profile-not-a-binary.md) a deployment exercise rather than a code change.
4. **One deliberate refusal, kept behind an argument.** Add a `rejectEverything` boolean. Implement `Filter` too, and when the flag is set, return an unschedulable status for every node. Like any extension point, the filter runs only when the profile enables `Concentrate` under `plugins.filter`. This is the reject-all plugin [module 5.1 asked for](06-three-rejections-three-plugins.md) and couldn't build. It costs four lines here, and it gives you an event message with **your own plugin's name in it**, which is worth producing once.
5. **No state outside `CycleState`.** The pod's label value is computed once. Where it lives is [the subject you already read](14-state-without-globals.md), and this is the lab that cashes it in.

## Steps

### 1. Build the binary

```sh
cd ~/src/k8s-academy/build/05-plugin
go build -o /tmp/scheduler ./cmd/scheduler && ls -lh /tmp/scheduler
```

:white_check_mark: **Expect:** a large binary. The link is the slow part, and its peak sits near the figure [the strand measured](../../strands/build-mechanics.md#measurements).

### 2. Run it as a second scheduler, from outside the cluster

This is stage 1: a profile of its own, before any image exists.

```sh
cat > /tmp/profile.yaml <<'EOF'
apiVersion: kubescheduler.config.k8s.io/v1
kind: KubeSchedulerConfiguration
clientConnection:
  kubeconfig: /home/zain/.kube/config
leaderElection:
  leaderElect: false
profiles:
- schedulerName: concentrate-scheduler
  plugins:
    score:
      enabled: [{name: Concentrate, weight: 10}]
  pluginConfig:
  - name: Concentrate
    args: {labelKey: app}
EOF
/tmp/scheduler --config=/tmp/profile.yaml -v=4
```

:white_check_mark: **Expect:** the scheduler starts, syncs its caches, and waits. Leave it running and use a second session.

### 3. Send it six pods

```sh
kubectl -n sched-lab create deployment spread --image=registry.k8s.io/pause:3.9 --replicas=6 \
  --dry-run=client -o yaml \
  | sed 's/^      containers:/      schedulerName: concentrate-scheduler\n      containers:/' \
  | kubectl -n sched-lab apply -f -
kubectl -n sched-lab get pods -l app=spread -o wide | awk '{print $7}' | sort | uniq -c
kubectl -n sched-lab describe pod -l app=spread | grep -m1 'Successfully assigned'
```

:white_check_mark: **Expect:**

- All six pods `Running`, all on `pair`'s one worker.
- The `Scheduled` event's `From` column says `concentrate-scheduler`, not `default-scheduler`.

**Why:** on `pair` the default profile would put all six on the worker too. The control plane is tainted, so only one node passes `Filter`. With one feasible node, `schedulePod` skips scoring entirely ("When only one node after predicate, just use it" in `schedule_one.go`). Stage 1 proves the binary runs, reads its profile and binds. The gate below proves the scoring. Lab 34 measures the placement on three nodes.

:warning: **If the pods stay `Pending` with no events**, check `schedulerName` in the pod spec and the `schedulerName` in the profile. They must match exactly.

## Gate

[Upstream's own framework test helpers](../../strands/build-mechanics.md#gates) are this artifact's objective harness, and the reason it has one where [artifact 1 does not](09-two-hundred-lines-that-schedule.md). Write a Go test that builds a framework with the helpers in `pkg/scheduler/testing/framework`, a snapshot of hand-built pods and nodes, and the pod and node wrappers in `pkg/scheduler/testing`. Then call your `Score` directly. Find the helpers first:

```sh
(cd ~/src/kubernetes && grep -rn 'func NewFramework\|WithSnapshotSharedLister\|func MakeNode\|func MakePod\|func RegisterScorePlugin\|func NewSnapshot' \
  pkg/scheduler/framework/runtime/framework.go pkg/scheduler/testing/*.go pkg/scheduler/testing/framework/*.go pkg/scheduler/backend/cache/snapshot.go | head)
go test ./pkg/concentrate/... -count=1 -v
```

Assert three things:

- A node with more matching pods scores higher.
- Normalisation maps your raw range onto the framework's 0–100.
- The empty-cluster case returns equal scores rather than an error.

**Make one of them fail on purpose and watch it fail.** A gate nobody has watched fail isn't evidence.

:white_check_mark: **Expect:** three passing assertions, and one deliberate failure seen and reverted.

## Verify from outside

Build and push the image, then confirm the registry has it. If this step is skipped, [module 5.6 has nothing to build with](33-forge-back-down-and-workhorse-up.md).

```sh
docker buildx build --platform linux/amd64 -t forge.lab:5000/academy/concentrate-scheduler:v1 --push .
curl -s http://forge.lab:5000/v2/academy/concentrate-scheduler/tags/list
```

:white_check_mark: **Expect:** `{"name":"academy/concentrate-scheduler","tags":["v1"]}`. The image is large; [the base image discussion](../../strands/build-mechanics.md#base-image) applies unchanged, and the registry has room.

### Check the disk

Disk is tighter than RAM here. A second k/k-scale module graph now sits beside the first.

```sh
df -h /; du -sh ~/go/pkg/mod ~/.cache/go-build
```

:white_check_mark: **Expect:** room left on `/`. Note the two `du` figures; [lab 33](33-forge-back-down-and-workhorse-up.md) reclaims them.

## Takeaway

> An out-of-tree plugin is one `WithPlugin` call and one profile stanza. The in-tree plugins have no privilege yours lacks.

Expect the effect, once there are nodes to choose between, to be strong but not absolute. Your plugin is one score among several, its weight is one number in the profile, and the resource scorers still have opinions. If placement doesn't change on three nodes, check normalisation before your logic.

## Write down

- [ ] [The module's write-down](../../phases/05-scheduler.md#m5-5): the extension point your plugin implements, and the `interface.go` line declaring it (in `staging/src/k8s.io/kube-scheduler/framework/`).
- [ ] The image tag.
- [ ] The placement counts with and without your profile, and why they're the same on `pair`.

## Clean up

Stop the stage-1 scheduler, then:

```sh
kubectl -n sched-lab delete deployment spread
rm /tmp/scheduler
```

**Keep the image in the registry.** It's the only artifact that survives into module 5.6, and rebuilding it there is impossible. **The topology stays.**

??? info "Resource notes"
    This is the phase's heaviest single moment: a `kube-scheduler` link on a 2560MB guest, with `pair` at 5.0GB. That's **7.5GB against [the 9.5GB ceiling](../../strands/lab-topologies.md#ceiling), 2.0GB of margin**. Don't run [the perf harness](17-a-hundred-nodes-that-do-not-exist.md) or a second build at the same time.
