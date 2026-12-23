<a id="the-cgroup-tree-under-one-pod"></a>
# Walk from the node's root cgroup down to one container, naming every level

!!! abstract "At a glance"
    **You will build:** a diagram of the worker's cgroup v2 tree, from `/sys/fs/cgroup` down to a single container, with the QoS level labelled. For each level it shows `memory.max` and `cpu.max`: which limits the kubelet set, which you set, and which are `max` because nobody did.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, worker `.131`. You need [the QoS classification](06-three-pods-three-classes.md): the tree's middle level *is* the class, and seeing it as a directory is the point.

    **Keep it running:** the `cgroups` namespace. [Labs 16](16-throttled-instead-of-killed.md) and [18](18-cpu-max-and-the-throttle-counter.md) write into these same cgroups.

## Why this matters

This is [the module's 6.4 artifact](../../phases/06-kubelet-node.md#m6-4). Requests and limits are fields in a pod spec until you see the files they become. The tree also explains [lab 14's](14-evicted-or-oomkilled.md) run B: nothing above a BestEffort pod stopped it.

## Setup

### 1. Create one pod of each class

All on the worker, so all three branches exist at once:

```sh
kubectl create ns cgroups
kubectl -n cgroups apply -f - <<'EOF2'
apiVersion: v1
kind: Pod
metadata: {name: g}
spec:
  nodeName: pair-worker
  containers: [{name: c, image: registry.k8s.io/pause:3.10, resources: {requests: {cpu: 100m, memory: 64Mi}, limits: {cpu: 100m, memory: 64Mi}}}]
---
apiVersion: v1
kind: Pod
metadata: {name: b}
spec:
  nodeName: pair-worker
  containers: [{name: c, image: registry.k8s.io/pause:3.10, resources: {requests: {cpu: 50m, memory: 32Mi}, limits: {memory: 128Mi}}}]
---
apiVersion: v1
kind: Pod
metadata: {name: be}
spec:
  nodeName: pair-worker
  containers: [{name: c, image: registry.k8s.io/pause:3.10}]
EOF2
```

:white_check_mark: **Expect:** `g`, `b` and `be` all `Running` on `pair-worker`.

## Steps

### 1. List the top of the tree

```sh
ssh zain@10.10.10.131 'find /sys/fs/cgroup/kubepods.slice -maxdepth 2 -type d | sort'
```

:white_check_mark: **Expect:** `kubepods-burstable.slice` and `kubepods-besteffort.slice` under `kubepods.slice`, and next to them `kubepods-pod<uid>.slice` directories for the Guaranteed pods, with no class directory of their own.

### 2. Print the files at every level

```sh
ssh zain@10.10.10.131 'for d in $(find /sys/fs/cgroup/kubepods.slice -type d | sort); do
    printf "%-90s mem.max=%-12s cpu.max=%-12s cur=%s\n" "${d#/sys/fs/cgroup/}" \
      "$(cat $d/memory.max 2>/dev/null)" "$(cat $d/cpu.max 2>/dev/null | tr " " "/")" \
      "$(cat $d/memory.current 2>/dev/null)"
  done'
```

:white_check_mark: **Expect:** one line per cgroup, from `kubepods.slice` down to `cri-containerd-<id>.scope` leaves. Most values are `max`. The Guaranteed pod shows `mem.max=67108864` and `cpu.max=10000/100000`.

### 3. Place your three pods in the tree

Map each pod UID to a directory:

```sh
kubectl -n cgroups get pods -o custom-columns=NAME:.metadata.name,QOS:.status.qosClass,UID:.metadata.uid
```

:white_check_mark: **Expect:** each UID appears in a slice name, with its dashes turned into underscores (the systemd cgroup driver does that).

### 4. Answer four questions from what you printed

Not from documentation:

1. Which of the three pods has **no QoS directory above it**, and what does that placement say about how the kubelet groups Guaranteed pods?
2. What is `memory.max` on the BestEffort pod's own cgroup, and on `kubepods-besteffort.slice`? Which of the two is the constraint that matters?
3. There is one more directory level below the pod. What lives there besides the container you asked for, and which lab met that process already?
4. What is `memory.max` on `kubepods.slice` itself, and where did that number come from? Compare it with the node's capacity and allocatable:

```sh
kubectl get node pair-worker -o jsonpath='{.status.capacity.memory} {.status.allocatable.memory}{"\n"}'
```

:white_check_mark: **Expect:**

1. `g`, the Guaranteed pod, sits **directly under `kubepods.slice`**. That asymmetry is not a quirk: a Guaranteed pod has nothing to share with its class, because its limit is its own.
2. `max` on both. For BestEffort, `memory.max` is `max` at every level up to `kubepods.slice`, which is why a BestEffort pod can take the whole node and why [run B of lab 14](14-evicted-or-oomkilled.md) had no cgroup to stop it.
3. Two directories per pod: the sandbox and the container. The sandbox is the [pause process](02-one-pod-is-how-many-cri-calls.md), turning up in a third place.
4. The node's memory capacity, the `MemTotal` the kernel reports, slightly under the 2048MB the VM was given. The kubelet sets `kubepods.slice` to capacity minus `kube-reserved` and `system-reserved`, and kubeadm sets neither. It does **not** subtract the eviction threshold, so allocatable is lower by exactly lab 12's `700Mi`. [Lab 17](17-where-the-ram-went.md) accounts for every megabyte.

## Takeaway

> The QoS class is a directory, except for Guaranteed pods, which don't need one.

## Write down

- [ ] The tree diagram with the levels named: root → `kubepods.slice` → QoS slice → pod → container.
- [ ] The `memory.max` and `cpu.max` values at each level.
- [ ] The four answers.

## Clean up

**Leave the namespace up.** [Labs 16](16-throttled-instead-of-killed.md) and [18](18-cpu-max-and-the-throttle-counter.md) write into these same cgroups. **The topology stays.**

??? info "Resource notes"
    Three `pause` pods; negligible. The tree is the artifact, and it costs nothing to produce.
