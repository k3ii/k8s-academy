<a id="three-rejections-three-plugins"></a>
# Three ways to make every node refuse, and three different sentences

!!! abstract "At a glance"
    **You will learn:** when no node fits, the event on the pod names *which* filter refused and *how many* nodes each refusal covered. The sentence is assembled from the plugin strings you read in lab 5, and you can produce any of them on demand by building the matching condition.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), **provisioned here**. Provision it [the standard way](../../strands/lab-topologies.md#provision); the nodes are at [the addresses in the strand](../../strands/lab-topologies.md#addresses). You need the rejection strings from [lab 5](05-the-smallest-plugin-that-exists.md).

    **Keep it running:** `pair` stays up through [lab 32](32-the-lease-changes-hands.md). Keep the `sched-lab` namespace; later labs use it.

## Why this matters

You have the strings written down. This is where they appear on a cluster. The event message is the thread [drill 5.C1](22-5c1-an-unschedulable-backlog.md) pulls, so learning to read it clause by clause pays off there. The [module](../../phases/05-scheduler.md#m5-1) planned a custom plugin for this; the resource notes explain why stock plugins stand in.

## Setup

### 1. Give `forge` a kubeconfig for the new cluster

```sh
ssh zain@10.10.10.125
mkdir -p ~/.kube && ssh zain@10.10.10.130 'sudo cat /etc/kubernetes/admin.conf' > ~/.kube/config
kubectl get nodes
```

:white_check_mark: **Expect:** two nodes, both `Ready`.

### 2. Create the namespace and record the starting state

```sh
kubectl create namespace sched-lab
kubectl get nodes -o custom-columns=NAME:.metadata.name,TAINTS:.spec.taints,UNSCHED:.spec.unschedulable
```

:white_check_mark: **Expect:** the control-plane node carries a `node-role.kubernetes.io/control-plane` `NoSchedule` taint, and the worker has none. Neither is unschedulable.

**Why:** one node already refuses most pods before you touch anything. Knowing which is the difference between reading `0/2` and reading `0/1`.

## Steps

Three constructions, each a separate pod. Read each event before you create the next pod. Replace `<cp-node>` and `<worker-node>` with the names from setup.

### 1. Unschedulable: cordon both nodes

```sh
kubectl cordon <cp-node>; kubectl cordon <worker-node>
kubectl -n sched-lab run probe-a --image=registry.k8s.io/pause:3.9 --restart=Never
kubectl -n sched-lab describe pod probe-a | sed -n '/Events/,$p'
kubectl uncordon <cp-node>; kubectl uncordon <worker-node>
```

:white_check_mark: **Expect:** a `FailedScheduling` event: `0/2 nodes are available: 2 node(s) were unschedulable.`, followed by a `preemption:` clause saying preemption won't help.

### 2. Untolerated taint: pin a pod to the control plane

Select the control-plane node by hostname, with no toleration:

```sh
kubectl -n sched-lab apply -f - <<'EOF'
apiVersion: v1
kind: Pod
metadata: {name: probe-b}
spec:
  nodeSelector: {kubernetes.io/hostname: <cp-node>}
  containers: [{name: pause, image: registry.k8s.io/pause:3.9}]
EOF
kubectl -n sched-lab describe pod probe-b | sed -n '/Events/,$p'
kubectl -n sched-lab get pod probe-b -o jsonpath='{.status.conditions[0]}{"\n"}'
```

:white_check_mark: **Expect:**

- **Two** clauses: `1 node(s) didn't match Pod's node affinity/selector, 1 node(s) had untolerated taint(s)`.
- The condition is `PodScheduled=False` with reason `Unschedulable`.

**Why:** the hostname selector refused the worker and the taint refused the control plane. The scheduler runs the filters against **every** node and reports a reason for each. On a single node it stops at the first filter that fails, so each node contributes exactly one clause.

The pod hasn't failed. It's waiting, and where it waits is [module 5.4](18-find-the-queue-yourself.md).

### 3. Selector matches nothing

Use a label no node carries. The pod tolerates the control-plane taint, so the selector is the only thing that can refuse it:

```sh
kubectl -n sched-lab run probe-c --image=registry.k8s.io/pause:3.9 --restart=Never \
  --overrides='{"spec":{"nodeSelector":{"academy.k3ii.dev/nonexistent":"true"},"tolerations":[{"key":"node-role.kubernetes.io/control-plane","operator":"Exists","effect":"NoSchedule"}]}}'
kubectl -n sched-lab describe pod probe-c | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** one clause: `0/2 nodes are available: 2 node(s) didn't match Pod's node affinity/selector.`

:warning: **Without the toleration, probe C prints the same sentence as probe B.** In the default profile `TaintToleration` runs before `NodeAffinity`, so the control-plane node reports its taint first and the selector clause never appears for it.

### 4. Match each clause to a plugin

Compare each clause with the strings from [lab 5](05-the-smallest-plugin-that-exists.md).

:white_check_mark: **Expect:**

- `were unschedulable` is `NodeUnschedulable`, and `had untolerated taint(s)` is `TaintToleration`. Both are in your lab 5 notes.
- `didn't match Pod's node affinity/selector` is `NodeAffinity`, which isn't one of the three tiny plugins. Find it in [your lab 4 mapping](04-what-actually-runs-by-default.md). If it isn't there, that's where to fix it.

## Takeaway

> A `FailedScheduling` message has one clause per reason, with a node count on each, and each node contributes the first filter that refused it.

## Write down

- [ ] The three messages verbatim, with the plugin behind each clause.
- [ ] One sentence on why probe B produced two clauses.

## Clean up

```sh
kubectl -n sched-lab delete pod probe-a probe-b probe-c
kubectl get nodes -o custom-columns=NAME:.metadata.name,UNSCHED:.spec.unschedulable
```

Confirm no node is left cordoned. A cordoned node left behind is the most confusing way to start [the next lab](07-fifteen-thirty-six-will-not-link-a-scheduler.md), because everything after it fails for a reason you already stopped suspecting. The topology stays.

??? info "Resource notes: one deviation from the phase"
    [The module](../../phases/05-scheduler.md#m5-1) asks for a one-line `Filter` plugin that rejects every node. Doing that here would need the out-of-tree scaffold, a `KubeSchedulerConfiguration`, a scheduler **link** and therefore [`forge` at 2560MB](../../strands/build-mechanics.md#p5-split). All of it would come three labs before the phase builds anything, and all of it is repeated at [lab 28](28-the-out-of-tree-plugin.md).

    The teaching target is the *event message and its attribution*, not the Go, and the default set already has plugins that refuse every node on demand. So this lab produces the observable from stock plugins, and the reject-everything plugin becomes a two-line variant of build artifact 2, where the toolchain already exists. [Lab 28](28-the-out-of-tree-plugin.md) carries it.

    Cost as run: `pair` at 5.0GB and `forge` at 1536MB against [the 9.5GB ceiling](../../strands/lab-topologies.md#ceiling). That's 3.0GB of margin, the phase's easiest moment.
