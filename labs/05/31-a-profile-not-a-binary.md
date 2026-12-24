<a id="a-profile-not-a-binary"></a>
# Stage 2, shape two: one process answering to two scheduler names

!!! abstract "At a glance"
    **You will build:** [your plugin's binary](28-the-out-of-tree-plugin.md) deployed in-cluster with a `KubeSchedulerConfiguration` carrying **two profiles**: one that behaves like the default, and one that enables your plugin. It's one process with one cache, answering to two `schedulerName` values.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the plugin](28-the-out-of-tree-plugin.md) and [the flag-to-config mapping](16-the-knob-that-cannot-move-here.md) you wrote when you first gave the real scheduler a config file. [The first deployment shape](30-a-second-scheduler-by-schedulername.md) was a separate binary with a name of its own. The contrast between the two is the exercise.

    **Keep it running:** the scheduler Deployment and its ConfigMap. [The lease lab](32-the-lease-changes-hands.md) needs both.

## Why this matters

Two schedulers mean two caches and two chances to disagree about a node. Two profiles mean one cache and no disagreement. This lab makes you find that in the source, then deploy it. Along the way, the framework scheduler's permission list turns out to be a readable summary of what the default profile looks at.

## Steps

### 1. Find what two profiles share

Read [KEP-1451](../../strands/source-reading.md#area-3-scheduler) and the profile package. Answer the question that decides the whole design: what is shared between two profiles in one scheduler, and what isn't?

```sh
cd ~/src/kubernetes
ls pkg/scheduler/profile/
grep -n 'func NewMap\|type Map\|frameworkFactory' pkg/scheduler/profile/profile.go
grep -n 'Profiles\[\|sched.Profiles' pkg/scheduler/schedule_one.go | head
```

:white_check_mark: **Expect:** a two-part answer. Each profile gets its own framework instance. The informers, the cache and the queue are shared.

**Why:** getting the second half wrong is what leads people to deploy three schedulers where one would do.

### 2. Write the two-profile configuration

```yaml
apiVersion: kubescheduler.config.k8s.io/v1
kind: KubeSchedulerConfiguration
leaderElection:
  leaderElect: false
profiles:
- schedulerName: academy-default
- schedulerName: academy-concentrate
  plugins:
    score:
      enabled: [{name: Concentrate, weight: 10}]
  pluginConfig:
  - name: Concentrate
    args: {labelKey: app}
```

Ship it as a ConfigMap and mount it. Run the image you pushed in [lab 28](28-the-out-of-tree-plugin.md) as a Deployment in `academy-build`, with its own ServiceAccount. Keep every manifest in `~/src/k8s-academy/build/05-plugin/deploy/`, as lab 30 did with `deploy/`, and apply them with `kubectl -n academy-build apply -f deploy/`. [Lab 34](34-placement-that-differs-measurably.md) reapplies the same directory on a new cluster. **Don't reuse the ClusterRole from [lab 30](30-a-second-scheduler-by-schedulername.md).** A framework scheduler needs a good deal more than a hand-written one, and finding out how much more is step 3.

:white_check_mark: **Expect:** a ConfigMap, a ServiceAccount and a Deployment in `academy-build`. The pod starts and then logs permission errors.

### 3. Add permissions until it runs

Start it with too few permissions on purpose. Read the errors and add rules until it runs. Then compare:

```sh
kubectl -n academy-build logs -l app=concentrate-scheduler --tail=40
kubectl get clusterrole toy-scheduler -o jsonpath='{.rules}' | tr ',' '\n' | wc -l
kubectl get clusterrole concentrate-scheduler -o jsonpath='{.rules}' | tr ',' '\n' | wc -l
```

There's a shortcut, and it's worth looking at before you decide not to take it. The cluster already has a ClusterRole for the real scheduler:

```sh
kubectl get clusterrole system:kube-scheduler -o yaml | head -40
kubectl get clusterrolebinding -o wide | grep 'system:kube-scheduler\|volume-scheduler'
```

:white_check_mark: **Expect:**

- `forbidden` lines naming pods, nodes, PVCs, storage classes, CSI objects, PDBs and more. Each one is a rule to add.
- The framework scheduler's ClusterRole is several times the size of the hand-written one.
- kubeadm's scheduler identity is bound to **two** ClusterRoles: `system:kube-scheduler` and `system:volume-scheduler`.

**Why:** your scheduler read pods and nodes. This one runs [the default plugin set](04-what-actually-runs-by-default.md), and those plugins read storage objects, topology labels, disruption budgets and more. **The permission list is a readable summary of what the default profile actually looks at.**

:warning: **If the log warns that it can't read the `extension-apiserver-authentication` ConfigMap**, the scheduler keeps running without it. To clear the warning, add a RoleBinding in `kube-system` to the existing `extension-apiserver-authentication-reader` Role.

### 4. Drive both profiles from one process

```sh
for p in academy-default academy-concentrate; do
  kubectl -n sched-lab create deployment $p --image=registry.k8s.io/pause:3.9 --replicas=6 \
    --dry-run=client -o yaml \
    | sed "s/^      containers:/      schedulerName: $p\n      containers:/" \
    | kubectl -n sched-lab apply -f -
done
kubectl -n sched-lab get pods -o wide | awk '{print $1, $7}' | sort -k2
kubectl -n sched-lab get events --field-selector reason=Scheduled \
  -o custom-columns=POD:.involvedObject.name,FROM:.reportingComponent | grep academy-
```

:white_check_mark: **Expect:**

- All twelve pods `Running`, all on `pair`'s one worker.
- Each pod's `Scheduled` event comes from the profile its pod named: `academy-default` or `academy-concentrate`.

**Why:** the placement can't differ on `pair`. Only one node passes `Filter`, and with one feasible node, scoring is skipped. The events prove one process served two names with two different plugin sets. [Lab 34](34-placement-that-differs-measurably.md) measures the placement difference on three workers.

### 5. Confirm it really is one process

```sh
kubectl -n academy-build get pods
kubectl -n academy-build logs -l app=concentrate-scheduler | grep -c 'academy-default\|academy-concentrate'
```

:white_check_mark: **Expect:** one `concentrate-scheduler` pod, and a log that mentions both profile names.

### 6. Compare the two shapes

This is what makes this a separate lab from [lab 30](30-a-second-scheduler-by-schedulername.md). Fill in a four-row table for the two shapes, with a verdict per row:

- what you had to write;
- what the API server sees;
- what happens to pods when it's down;
- what it costs to add a third behaviour.

:white_check_mark: **Expect:** the last row decides it. A third behaviour is a new profile stanza in a ConfigMap here. There, it's a new image, Deployment, ServiceAccount and ClusterRole.

## Takeaway

> Two schedulers means two caches and two chances to disagree about a node. Two profiles means one cache and no disagreement possible.

## Write down

- [ ] The answer to step 1.
- [ ] The two ClusterRole sizes, with three examples of what the larger one has that the smaller doesn't.
- [ ] The event sources for the twelve pods, and why their placement is the same on `pair`.
- [ ] The four-row comparison table, with verdicts.

## Clean up

```sh
kubectl -n sched-lab delete deployment academy-default academy-concentrate
```

Leave the scheduler Deployment and its ConfigMap; [the next lab](32-the-lease-changes-hands.md) needs both. **The topology stays.**

??? info "Resource notes"
    A second scheduler process now runs inside `pair`, with the default plugin set and its informers. That's a heavier resident than [artifact 1](30-a-second-scheduler-by-schedulername.md), but it fits comfortably and nothing compiles. 7.5GB total.
