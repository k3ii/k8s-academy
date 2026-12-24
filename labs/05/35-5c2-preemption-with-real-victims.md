<a id="5c2-preemption-with-real-victims"></a>
# 5.C2 — a real eviction: which pod died, on which node, and why that one

!!! abstract "At a glance"
    **You will learn:** with two single-core workers genuinely full, one high-priority pod makes the scheduler choose a node, choose a **minimal** set of victims on it, and evict them. The node choice and the victim choice are separately explicable from `SelectVictimsOnNode` and the code around it, and you can predict both before submitting the pod.

    **Before you start:** [`workhorse`](../../strands/lab-topologies.md#workhorse), continued. You need [the nomination mechanism](25-priority-and-the-nominated-node.md) and [the victim-selection reading](26-selectvictimsonnode-and-a-pdb-that-forbids.md), both done on a cluster with only ever one candidate. This is [drill 5.C2](../../phases/05-scheduler.md#chaos) and [the capstone's core](37-the-capstone-narrative.md).

## Why this matters

The scarcity here is real, not arranged, because [the lab ceiling produced it](../../strands/chaos.md#principle). With two candidate nodes, preemption has two decisions to make, and you can check each against the code. The drill's timestamped sequence is the raw material for the capstone.

## Setup

### 1. Recreate the PriorityClasses, plus one in between

Create the PriorityClasses from [lab 25](25-priority-and-the-nominated-node.md) again on this cluster, then add a middle one:

```sh
kubectl apply -f - <<'EOF'
apiVersion: scheduling.k8s.io/v1
kind: PriorityClass
metadata: {name: academy-mid}
value: 5000
EOF
kubectl get priorityclass | grep academy
```

:white_check_mark: **Expect:** `academy-low` (100), `academy-mid` (5000) and `academy-high` (100000).

### 2. Fill the two workers unevenly, with mixed priorities

Place a mix on each worker, by hand and with `nodeName` where necessary: several `academy-low` pods of different sizes, and one or two `academy-mid`. Record the exact inventory as a table before you start: name, node, priority, CPU request.

:white_check_mark: **Expect:** both workers close to their allocatable CPU, and a written inventory table.

**Why:** victim selection needs something to choose between. **That table is the input to your prediction, and the drill is worthless without it.**

### 3. Get a way to read the scheduler's metrics

`kubectl get --raw /metrics` returns the API server's metrics, with no `scheduler_` series. [Lab 13](13-why-the-bind-is-async.md) used a `metrics-reader` ServiceAccount on `pair`, which is gone. Create it again here, and point the helper at the `workhorse` control plane, where the cluster's `kube-scheduler` (the one that schedules `raider`) serves metrics:

```sh
kubectl -n kube-system create serviceaccount metrics-reader
kubectl create clusterrolebinding metrics-reader --clusterrole=system:monitoring --serviceaccount=kube-system:metrics-reader
smetrics() { ssh zain@10.10.10.140 "curl -sk -H 'Authorization: Bearer $(kubectl -n kube-system create token metrics-reader)' https://127.0.0.1:10259/metrics"; }
smetrics | grep -c '^scheduler_'
```

:white_check_mark: **Expect:** a count in the hundreds.

## Steps

### 1. Predict all three answers in writing

Which node the preemptor takes, which pods on it are evicted, and how many. State the rule you used for each. If your victim rule is "the smallest number of pods", also say what happens when two sets tie.

:white_check_mark: **Expect:** three predictions, each with a rule.

### 2. Start the observers

Use three sessions. The drill is a sequence, and the sequence is what the capstone narrates:

```sh
kubectl -n sched-lab get pods -o wide -w
kubectl get events -A -w --field-selector reason=Preempted
while :; do date +%T.%N; kubectl -n sched-lab get pod raider \
  -o jsonpath='{.status.nominatedNodeName}{" "}{.spec.nodeName}{"\n"}' 2>/dev/null; sleep 0.2; done
```

:white_check_mark: **Expect:** the current pods listed, no `Preempted` events yet, and a timestamp loop printing empty lines.

### 3. Submit the preemptor

Size it so it fits on exactly one of the two workers after eviction:

```sh
kubectl -n sched-lab run raider --image=registry.k8s.io/pause:3.9 --restart=Never \
  --overrides='{"spec":{"priorityClassName":"academy-high","containers":[{"name":"pause","image":"registry.k8s.io/pause:3.9","resources":{"requests":{"cpu":"700m"}}}]}}'
```

:white_check_mark: **Expect:** in order, `raider` gets a `nominatedNodeName`, `Preempted` events name victims on that node only, the victims terminate, and `raider` binds there.

### 4. Capture the queue transitions

This is the part [the module asks you to narrate](../../phases/05-scheduler.md#m5-6), and it's gone in thirty seconds. Sample the metrics repeatedly through the sequence, not once at the end:

```sh
smetrics | grep -E '^scheduler_pending_pods|^scheduler_preemption'
kubectl -n sched-lab describe pod raider | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** `scheduler_pending_pods{queue="unschedulable"}` rises to 1 and falls back. `scheduler_preemption_attempts_total` goes up, and `scheduler_preemption_victims` records how many pods were evicted.

### 5. Follow the victims

A preempted pod owned by a Deployment is replaced. A bare pod isn't. Note which of yours were which, and where the replacements went:

```sh
kubectl -n sched-lab get pods -o wide
kubectl get events -A --field-selector reason=Preempted -o custom-columns=\
TIME:.eventTime,OBJ:.involvedObject.name,MSG:.message
```

:white_check_mark: **Expect:**

- Each victim has a `Preempted by pod … on node …` event.
- Victims owned by Deployments come back at once, and are themselves unschedulable. The cluster ends with the preemptor running and a new backlog of low-priority pods.

**Why:** **preemption doesn't reduce demand; it re-orders it.** A cluster that's permanently over-subscribed preempts continuously. Note whether any replacement landed on the *other* worker, the only place the pressure could go.

### 6. Score your prediction

Where it was wrong, find the reason in the code you already read, not in the event:

```sh
cd ~/src/kubernetes
grep -n 'func .*SelectVictimsOnNode\|func pickOneNodeForPreemption' -r pkg/scheduler/framework/
```

:white_check_mark: **Expect:**

- One node, not both. The evicted pods are the **lowest priority** ones that free enough room.
- Ties between candidates are broken by a rule you can find, not by chance.

**Why:** the two most common surprises are the node choice and a larger-than-minimum victim set. The node choice is a scoring step among *candidate nodes* that most people forget (`pickOneNodeForPreemption`: fewest PDB violations, then lowest top victim priority, and so on). A larger victim set happens when the pods don't divide evenly. In 1.35 the method is exported, `SelectVictimsOnNode`, so a lowercase grep finds nothing.

### 7. Answer the capstone question now, while it's in front of you

When did `raider` leave the unschedulable set? Was it moved by the victims' deletion, or by the periodic flush? The metric labels from [lab 23](23-the-hint-that-decides-a-retry.md) answer this, and nothing else does.

:white_check_mark: **Expect:** an event-driven move within about a second of the victims' deletion, not the minutes-long flush.

**Why:** the difference between a second and several minutes is the sharpest evidence in the phase that the hint machinery is doing real work. Check it; don't assume it.

## Takeaway

> Preemption picks a node, then the fewest and lowest-priority victims on it. It doesn't reduce demand; it re-orders it.

## Write down

Write it as if you won't remember any of it, because you won't. This is the raw material for [the capstone](37-the-capstone-narrative.md).

- [ ] The starting inventory table.
- [ ] Your three predictions, with the rules.
- [ ] The timestamped sequence.
- [ ] The scored result, with a `SelectVictimsOnNode` citation for each surprise.
- [ ] The answer to step 7.

## Clean up

```sh
kubectl -n sched-lab delete pod --all
kubectl -n sched-lab delete deployment --all
kubectl -n sched-lab get pods -o wide
```

Confirm both workers are empty. Keep the three PriorityClasses. The `metrics-reader` ServiceAccount stays too; it goes with `workhorse` at [the capstone](37-the-capstone-narrative.md). **The topology stays:** [5.C3](36-5c3-a-spread-nobody-can-satisfy.md) needs the same three nodes.

??? info "Resource notes"
    The cluster is deliberately full; that's the drill. With both workers at their CPU limit, new pods won't schedule, including anything you forget to account for. `workhorse` at 7.0GB plus `forge` at 1536MB is 8.5GB, 1.0GB margin.
