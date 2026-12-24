<a id="5c3-a-spread-nobody-can-satisfy"></a>
# 5.C3 — unschedulable for a reason that is not scarcity, and says so

!!! abstract "At a glance"
    **You will learn:** a `topologySpreadConstraints` that no node can satisfy leaves a pod `Unschedulable` on a cluster with plenty of free capacity. The event message tells it apart from resource starvation with no further investigation. The same is true of a pod anti-affinity that can't be met. The diagnostic skill is reading one sentence, and the drill proves you can.

    **Before you start:** [`workhorse`](../../strands/lab-topologies.md#workhorse), continued and **empty**. The emptiness is the experimental control: no refusal here can be about capacity. You need [the rejection strings](06-three-rejections-three-plugins.md) and [the backlog drill](22-5c1-an-unschedulable-backlog.md), where every cause was about resources. This is [drill 5.C3](../../phases/05-scheduler.md#chaos), the deliberate contrast.

## Why this matters

An on-call engineer who sees `Pending` pods adds nodes. Here, adding nodes fixes nothing, and the event says so in one sentence. Telling a plugin name and a constraint apart from a resource name and a number is what stops someone from scaling a cluster to fix a configuration error.

## Setup

### 1. Label the two workers into zones

Spreading needs a topology to spread over:

```sh
kubectl label node <worker-1> topology.kubernetes.io/zone=za-a --overwrite
kubectl label node <worker-2> topology.kubernetes.io/zone=za-b --overwrite
kubectl get nodes -L topology.kubernetes.io/zone
kubectl describe node <worker-1> | grep -A6 'Allocated resources'
```

:white_check_mark: **Expect:** two workers in two zones, the control plane with no zone, and almost nothing allocated.

## Steps

### 1. Apply a spread that can be satisfied

Do this first, so the failing case has a control:

```sh
kubectl -n sched-lab apply -f - <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: {name: spread-ok}
spec:
  replicas: 4
  selector: {matchLabels: {app: spread-ok}}
  template:
    metadata: {labels: {app: spread-ok}}
    spec:
      topologySpreadConstraints:
      - maxSkew: 1
        topologyKey: topology.kubernetes.io/zone
        whenUnsatisfiable: DoNotSchedule
        labelSelector: {matchLabels: {app: spread-ok}}
      containers: [{name: pause, image: registry.k8s.io/pause:3.9}]
EOF
kubectl -n sched-lab get pods -l app=spread-ok -o wide
```

:white_check_mark: **Expect:** four pods `Running`, two in each zone.

### 2. Make it unsatisfiable

Ask for three zones on a cluster that has two. `minDomains: 3` tells the plugin that while fewer than three zones exist, the emptiest zone counts as zero pods:

```sh
kubectl -n sched-lab apply -f - <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: {name: spread-bad}
spec:
  replicas: 4
  selector: {matchLabels: {app: spread-bad}}
  template:
    metadata: {labels: {app: spread-bad}}
    spec:
      topologySpreadConstraints:
      - maxSkew: 1
        minDomains: 3
        topologyKey: topology.kubernetes.io/zone
        whenUnsatisfiable: DoNotSchedule
        labelSelector: {matchLabels: {app: spread-bad}}
      containers: [{name: pause, image: registry.k8s.io/pause:3.9}]
EOF
kubectl -n sched-lab get pods -l app=spread-bad -o wide
```

:white_check_mark: **Expect:** two pods `Running`, one per zone, and two `Pending`.

**Why:** with `maxSkew: 1` and a minimum of zero, each zone can hold one pod. A second pod in either zone would make the skew 2.

:warning: **Don't fake the third zone with a `nodeAffinity` for `za-c`.** That fails in `NodeAffinity` (`didn't match Pod's node affinity/selector`), not in the spread plugin, and `ScheduleAnyway` wouldn't fix it.

### 3. Make it unsatisfiable a second way

This produces a *different* sentence. Three replicas with a required pod anti-affinity on the hostname, on a cluster with two schedulable nodes:

```sh
kubectl -n sched-lab apply -f - <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: {name: anti}
spec:
  replicas: 3
  selector: {matchLabels: {app: anti}}
  template:
    metadata: {labels: {app: anti}}
    spec:
      affinity:
        podAntiAffinity:
          requiredDuringSchedulingIgnoredDuringExecution:
          - topologyKey: kubernetes.io/hostname
            labelSelector: {matchLabels: {app: anti}}
      containers: [{name: pause, image: registry.k8s.io/pause:3.9}]
EOF
```

:white_check_mark: **Expect:** two pods `Running`, one per worker, and the third `Pending`.

### 4. Read the messages side by side

Put them next to the resource message from [5.C1](22-5c1-an-unschedulable-backlog.md):

```sh
for d in spread-ok spread-bad anti; do
  echo "--- $d"
  kubectl -n sched-lab get pods -l app=$d --field-selector spec.nodeName= -o name \
    | head -1 | xargs -r -I{} kubectl -n sched-lab describe {} | sed -n '/Events/,$p' | tail -4
done
```

:white_check_mark: **Expect:**

- `spread-ok`: nothing, because no pod is pending.
- `spread-bad`: `0/3 nodes are available: 1 node(s) had untolerated taint …, 2 node(s) didn't match pod topology spread constraints.`
- `anti`: `… 2 node(s) didn't match pod anti-affinity rules.`
- Neither contains the word `Insufficient`.

**Why:** **that single distinction, a plugin's constraint versus a resource name and a number, is the drill's entire deliverable.**

### 5. Confirm the cluster isn't full

This is the whole point, and it takes one command:

```sh
kubectl describe node <worker-1> <worker-2> | grep -A6 'Allocated resources'
```

:white_check_mark: **Expect:** CPU and memory requests far below allocatable on both workers.

### 6. Change the failure into a preference

`minDomains` is only valid with `DoNotSchedule`, so remove it in the same patch:

```sh
kubectl -n sched-lab patch deployment spread-bad --type=json -p '[
  {"op":"remove","path":"/spec/template/spec/topologySpreadConstraints/0/minDomains"},
  {"op":"replace","path":"/spec/template/spec/topologySpreadConstraints/0/whenUnsatisfiable","value":"ScheduleAnyway"}]'
kubectl -n sched-lab get pods -l app=spread-bad -o wide
```

:white_check_mark: **Expect:** all four `spread-bad` pods schedule at once.

**Why:** `ScheduleAnyway` makes the constraint a score rather than a filter. Note what that trades away: the pods run, possibly unevenly, and nothing but the distribution tells you the constraint was violated.

### 7. Read the two plugins that produced these messages

Answer why each needs a `PreFilter`:

```sh
cd ~/src/kubernetes
ls pkg/scheduler/framework/plugins/podtopologyspread/ pkg/scheduler/framework/plugins/interpodaffinity/
grep -n 'ErrReason\|func (pl \*PodTopologySpread) PreFilter' pkg/scheduler/framework/plugins/podtopologyspread/*.go | head
grep -n 'ErrReason' pkg/scheduler/framework/plugins/interpodaffinity/*.go | head
```

[KEP-895 and KEP-3022](../../strands/source-reading.md#area-3-scheduler) are the background. From the code, answer: what does `PreFilter` compute once that `Filter` would otherwise recompute per node, and why is anti-affinity the more expensive of the two?

:white_check_mark: **Expect:**

- The exact message strings from step 4, as `ErrReason…` constants.
- Anti-affinity's `PreFilter` accounts for every existing pod matching the selector across the whole cluster.

**Why:** that's why the area flags this pair as the expensive plugins, and why large clusters tune them first.

### 8. Classify each failure from the message alone

With anti-affinity, the third replica is unschedulable *forever* on a two-node cluster, and adding a node fixes it. With the zone spread, adding a node fixes nothing unless it carries a third zone label. Say which is a capacity incident and which is a configuration incident.

:white_check_mark: **Expect:** one written line per failure, each naming its fix.

## Takeaway

> A message that names a constraint is a configuration incident. Only a resource name and a number says "add capacity".

## Write down

- [ ] The four messages together as a diagnostic table: both from this drill, one from [5.C1](22-5c1-an-unschedulable-backlog.md) and one from [26](26-selectvictimsonnode-and-a-pdb-that-forbids.md): the `No preemption victims found` tail in its Check yourself. Give each its message shape, plugin, meaning and smallest fix. You'll use this page again; it's the phase's most portable artifact.
- [ ] The node allocation showing free capacity.
- [ ] Which pods scheduled after step 6.

## Clean up

```sh
kubectl -n sched-lab delete deployment spread-ok spread-bad anti
kubectl label node <worker-1> <worker-2> topology.kubernetes.io/zone-
```

Leave the labels in place only if [the capstone](37-the-capstone-narrative.md) narrative needs them. Decide now, not later. **The topology stays:** the capstone is the last lab on it.

??? info "Resource notes"
    About ten pause pods with no resource requests, on an otherwise empty cluster; a few stay pending. It's deliberately the lightest lab in module 5.6, because the finding is a sentence rather than a load. 8.5GB total, 1.0GB margin.
