<a id="throttled-instead-of-killed"></a>
# Write one number into a cgroup by hand and turn an OOMKill into a slowdown

!!! abstract "At a glance"
    **You will learn:** cgroup v2 has a throttle for memory as well as a wall, and the difference is one file. `memory.high` makes a process stall under reclaim. `memory.max` gets it killed. By default Kubernetes sets only `memory.max`, so you write `memory.high` by hand and see what the `MemoryQoS` feature gate would give you.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, on the worker `.131`. You need [the cgroup tree](15-the-cgroup-tree-under-one-pod.md): its method for finding a pod's cgroup directory, and the `cgroups` namespace still up.

## Why this matters

[Lab 14](14-evicted-or-oomkilled.md) ended with a kill. This lab is its contained counterpart: the same kind of overshoot, slowed down instead of killed, inside one pod's cgroup. Seeing both behaviours on one pod tells you what you'd gain from turning the throttle on, before you decide whether you want it.

## Steps

### 1. Read the KEP and check this node's gate

Read KEP-2570, Memory QoS with cgroups v2, for two answers:

- What formula does it use to derive `memory.high` from a pod's requests and limits?
- Why is a *throttle* better than a *kill* for a workload that briefly overshoots?

Then check whether this node would set it for you:

```sh
grep -rn 'MemoryQoS' ~/src/kubernetes/pkg/features/kube_features.go
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/configz" | jq '.kubeletconfig.featureGates'
```

:white_check_mark: **Expect:**

- The formula: `memory.high = requests + memoryThrottlingFactor × (limits − requests)`, rounded down to a page. The factor defaults to 0.9. It's written on the *container's* cgroup, and not for Guaranteed pods.
- `MemoryQoS` is still Alpha and off by default, as it has been since 1.22. `featureGates` on this node is empty or doesn't name it, so the gate is off.

### 2. Replace pod `b` with one that allocates

Keep the same 128Mi limit. The `sleep 60` gives you a minute to set the throttle before the pod starts filling memory:

```sh
kubectl -n cgroups delete pod b --now
kubectl -n cgroups apply -f - <<'EOF2'
apiVersion: v1
kind: Pod
metadata: {name: b}
spec:
  nodeName: pair-worker
  containers:
  - name: c
    image: busybox:1.36
    command: ["sh","-c","sleep 60; i=0; while true; do dd if=/dev/zero of=/fill/$i bs=1M count=8 2>/dev/null; i=$((i+1)); sleep 2; done"]
    volumeMounts: [{name: fill, mountPath: /fill}]
    resources: {requests: {memory: 32Mi}, limits: {memory: 128Mi}}
  volumes: [{name: fill, emptyDir: {medium: Memory}}]
EOF2
```

Print its cgroup directory straight away. The new pod has a new UID, so the path from lab 15 no longer applies:

```sh
echo /sys/fs/cgroup/kubepods.slice/kubepods-burstable.slice/kubepods-burstable-pod$(kubectl -n cgroups get pod b -o jsonpath='{.metadata.uid}' | tr - _).slice
```

:white_check_mark: **Expect:** pod `b` `Running`, and a path ending in `kubepods-burstable-pod<uid>.slice`.

**Why:** the emptyDir is `tmpfs`, so every file `dd` writes is memory charged to the pod. Without swap, the kernel can't reclaim it.

:warning: **If more than a minute has passed** before you reach step 3, the pod has already hit its limit and is restarting. Recreate it and move faster.

### 3. Set the throttle by hand, well under the limit

Use the path you printed. Leave this loop running:

```sh
ssh zain@10.10.10.131 'CG=<the pod cgroup path>; \
  echo 64M | sudo tee $CG/memory.high; \
  while :; do printf "cur=%-10s high=%-10s max=%-10s\n" \
    "$(cat $CG/memory.current)" "$(cat $CG/memory.high)" "$(cat $CG/memory.max)"; \
    cat $CG/memory.events | tr "\n" " "; echo; sleep 2; done'
```

In a second terminal, watch the pod:

```sh
kubectl -n cgroups get pod b -w
```

Watch the `memory.events` line. It has separate counters for `high`, `max`, `oom` and `oom_kill`, and the whole lab is in which of them moves.

:white_check_mark: **Expect:**

- `memory.current` reaches about 64M, then creeps past it slowly instead of jumping ahead 8MB every 2 seconds.
- The `high` counter climbing steadily. `max`, `oom` and `oom_kill` stay at zero.
- The pod still `Running`, with `RESTARTS` at 0, for as long as you watch.
- `high=67108864` on every line. Nothing puts the old value back.

**Why:** each allocation over `memory.high` makes the process wait while the kernel tries to reclaim. The workload is slow, not dead. For a cache or a JVM heap, that's usually the outcome you'd choose. `tmpfs` pages can't be reclaimed without swap, so the throttle only slows this pod down. It doesn't stop the climb. The kernel docs say it directly: `memory.high` may be breached, and it never calls the OOM killer.

**Why the value stays:** with `MemoryQoS` off, the kubelet never writes `memory.high`. The kubelet writes `memory.max` from the spec. This file is yours.

### 4. Remove the throttle and let it hit the wall

```sh
ssh zain@10.10.10.131 'CG=<the pod cgroup path>; echo max | sudo tee $CG/memory.high'
```

:white_check_mark: **Expect:**

- `memory.current` climbs to the 128Mi limit within seconds.
- The `max` and `oom_kill` counters move.
- The container is OOM-killed and `RESTARTS` goes up. It keeps restarting, because the `tmpfs` files survive the restart and still count against the limit.

**Why:** same pod, same spec, same limit. The only difference is one file that Kubernetes didn't write.

## Takeaway

> `memory.max` kills. `memory.high` makes the process wait. Kubernetes writes only the first unless you turn on `MemoryQoS`.

## Write down

- [ ] The `memory.events` deltas for both halves, and what the pod did in each.
- [ ] The KEP's formula, and whether the gate is on for this node.
- [ ] One sentence on when you'd want the throttle and when you wouldn't.

## Clean up

```sh
kubectl -n cgroups delete pod b --now
```

**Keep the `cgroups` namespace** for [lab 18](18-cpu-max-and-the-throttle-counter.md). **The topology stays.**

??? info "Resource notes"
    Capped at 128Mi by the pod's own limit. Nothing reaches the node. This is the *contained* counterpart to [lab 14](14-evicted-or-oomkilled.md).
