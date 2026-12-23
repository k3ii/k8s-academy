<a id="placement-that-differs-measurably"></a>
# The same workload, two profiles, three nodes, two distributions

!!! abstract "At a glance"
    **You will build:** a placement measurement across three nodes. The same Deployment is scheduled by the default profile and by your plugin's profile, with per-node counts, repeated enough times to show the difference is the plugin and not the order pods happened to arrive in.

    **Before you start:** [`workhorse`](../../strands/lab-topologies.md#workhorse), continued from [the provision](33-forge-back-down-and-workhorse-up.md): two schedulable workers with **one core each**. You need [the plugin image](28-the-out-of-tree-plugin.md) and [the two-profile deployment shape](31-a-profile-not-a-binary.md). You built both on a cluster where this measurement wasn't worth taking. This is the module that [earns the third node](../../strands/build-mechanics.md#p5-split).

    **Keep it running:** the plugin scheduler. The drills after this use it.

## Why this matters

On `pair`, one schedulable node meant scoring never ran. Here, with two workers, your plugin finally gets a vote, and you can measure it. You'll also see that a scoring plugin doesn't decide placement. It bids, and the weights decide who wins.

## Setup

### 1. Deploy the plugin scheduler from the registry

The cluster is new, so its namespaces and manifests are too. Use the same ConfigMap and RBAC shape as [lab 31](31-a-profile-not-a-binary.md), with the leader election from [lab 32](32-the-lease-changes-hands.md). Nothing is built; the image and the manifests come across unchanged. Add `-v=10` to the scheduler's container args, so per-plugin scores reach the log for step 5.

```sh
kubectl create namespace academy-build
kubectl create namespace sched-lab
kubectl -n academy-build apply -f ~/src/k8s-academy/build/05-plugin/deploy/
kubectl -n academy-build get deploy,cm
kubectl -n academy-build logs -l app=concentrate-scheduler --tail=10
```

:white_check_mark: **Expect:** the `concentrate-scheduler` Deployment ready, the ConfigMap present, and a log showing caches synced and the lease acquired.

## Steps

### 1. Predict the two distributions in writing

Before submitting anything, write a number per node for each profile. You wrote what your plugin scores, and you have [the default set's scoring](04-what-actually-runs-by-default.md) on paper. You have the information to get this right.

:white_check_mark: **Expect:** two predicted rows of three numbers, each summing to eight.

### 2. Baseline on an empty cluster, three times

One run is an anecdote:

```sh
for run in 1 2 3; do
  kubectl -n sched-lab create deployment base-$run --image=registry.k8s.io/pause:3.9 --replicas=8 \
    --dry-run=client -o yaml \
    | sed 's/^      containers:/      schedulerName: academy-default\n      containers:/' \
    | kubectl -n sched-lab apply -f -
  sleep 15
  kubectl -n sched-lab get pods -l app=base-$run -o wide --no-headers | awk '{print $7}' | sort | uniq -c
  kubectl -n sched-lab delete deployment base-$run
  sleep 10
done
```

:white_check_mark: **Expect:** the default profile spreads nearly evenly across the two workers, about four and four, in every run.

### 3. Run the same three against your profile

Substitute `academy-concentrate` for `academy-default`, and change nothing else.

:white_check_mark: **Expect:** your plugin concentrates. Most or all of the eight land on one worker. Runs of the *same* profile vary a little, much less than the difference between profiles.

**Why:** that comparison is what makes this a measurement, not an observation.

### 4. Run both profiles under contention

This is the case that matters, and the one `pair` couldn't produce. Give the pods a request large enough that a node holds only a few:

```sh
kubectl -n sched-lab create deployment load --image=registry.k8s.io/pause:3.9 --replicas=6 \
  --dry-run=client -o yaml \
  | sed 's/^      containers:/      schedulerName: academy-concentrate\n      containers:/' \
  | sed 's/^        resources: {}/        resources: {requests: {cpu: 300m}}/' \
  | kubectl -n sched-lab apply -f -
kubectl -n sched-lab get pods -l app=load -o wide
```

Record the placement, delete the `load` deployment, and repeat with `academy-default`.

:white_check_mark: **Expect:** neither worker holds all six. Each fits only two or three at 300m. Your profile fills one worker before using the other. The default profile alternates.

### 5. Find where your plugin lost an argument

Some pods are placed against your plugin's preference, because it's one weighted score among several. Read the scores directly:

```sh
kubectl -n academy-build logs -l app=concentrate-scheduler | grep -E 'Plugin scored node|final score' | tail -30
```

Then change the weight in the ConfigMap from 10 to 1, restart the scheduler, delete `load`, and re-run step 4 with `academy-concentrate`. Record the placement at both weights.

:white_check_mark: **Expect:**

- A `Plugin scored node` line per plugin and node (already multiplied by the weight), then a `final score` per node.
- At weight 1, the resource scorers outvote you more often, and placement drifts toward the default spread.

**Why:** concentration and capacity fight. Your plugin wants the loaded node, the resource scorer wants the empty one, and the weights decide. **A scoring plugin doesn't decide placement; it bids for it.** Step 5 gives that bid a number.

### 6. Answer: wrong, or outvoted?

At weight 1, is your plugin *wrong*, or merely *outvoted*? Say which score outvoted it, and what that score is protecting.

:white_check_mark: **Expect:** a named plugin (from the log in step 5) and one sentence on what it protects.

### 7. Check why the control plane got nothing

The control-plane node receives nothing throughout. Confirm whether that's a filter result or a score result. Check it against [the rejection strings](06-three-rejections-three-plugins.md):

```sh
kubectl describe node <control-plane> | grep Taints
kubectl -n academy-build logs -l app=concentrate-scheduler | grep -c '<control-plane>.*final score'
```

:white_check_mark: **Expect:** a `NoSchedule` taint, and no score lines for the control-plane node.

**Why:** it's a filter result. That's the difference between "no node wanted it" and "the node was never a candidate".

## Takeaway

> A scoring plugin doesn't decide placement. It bids for it, and the weights in the profile set the price.

## Write down

- [ ] Your predictions, scored against the measured distributions.
- [ ] The six baseline runs.
- [ ] The contended runs, with their weights.
- [ ] The answer to step 6. [The capstone](37-the-capstone-narrative.md) uses the contended numbers.

## Clean up

Delete everything, then confirm both workers have their full allocatable CPU free before the drill:

```sh
kubectl -n sched-lab delete deployment --all
kubectl describe node <worker-1> <worker-2> | grep -A6 'Allocated resources'
```

A leftover 300m request makes [5.C2](35-5c2-preemption-with-real-victims.md) preempt something you didn't intend. Leave the plugin scheduler running. **The topology stays.**

??? info "Resource notes"
    Up to fourteen pause pods on two single-core workers, deliberately requesting enough to contend. `workhorse` at 7.0GB plus `forge` at 1536MB is 8.5GB, **1.0GB of margin**, the phase's tightest. Nothing compiles; `forge` is a registry and a shell. At `-v=10` the scheduler logs heavily; that's disk on the node, not memory.
