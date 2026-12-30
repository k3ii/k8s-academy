<a id="chaos-disk-fill"></a>
# Chaos drill 8.C5 — fill the disk

!!! abstract "At a glance"
    **You will learn:** how the kubelet's response to disk pressure differs from its response to memory pressure, and which thresholds drive each.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [8.C3](16-chaos-detach-failure.md). Have your notes from P6's eviction labs ([lab 12](../06/12-an-eviction-you-configured.md) and [lab 14](../06/14-evicted-or-oomkilled.md)) open; this drill is scored against them.

## Why this matters

This is [drill 8.C5](../../phases/08-storage.md#chaos), and it connects to [P6](../../phases/06-kubelet-node.md). For memory, the kubelet races the kernel's OOM killer. For disk there is no kernel killer: a full disk only returns `ENOSPC` to whoever writes next. So the kubelet is the only actor, and its first move is to free space that no pod owns.

:warning: **The worker's disk is 20G**, and it holds the container images, the kubelet's volumes and your fill file. **Fill toward the threshold, never to 100%**, and read [the ceiling](../../strands/lab-topologies.md#ceiling) first. A node whose root filesystem is genuinely full may not recover without a reprovision, and a reprovision costs the rest of this chain.

## Steps

### 1. Record the baseline

```sh
kubectl describe node pair-worker | sed -n '/Conditions/,/Addresses/p'
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/configz" \
  | jq '.kubeletconfig | {evictionHard, evictionSoft, evictionPressureTransitionPeriod, imageGCHighThresholdPercent}'
ssh zain@10.10.10.131 'df -h /var/lib/kubelet'
```

:white_check_mark: **Expect:**

- `DiskPressure` `False`.
- The default hard thresholds: `nodefs.available: 10%`, `imagefs.available: 15%`, plus `memory.available: 100Mi` and the two `inodesFree: 5%`. **No soft thresholds** are set by default, so there's no grace period to wait through.
- `evictionPressureTransitionPeriod` `5m0s`.
- One root filesystem. With containerd, the images live on the same filesystem, so `nodefs` is the signal that matters.

### 2. Start a filler and a bystander

Both run on the worker. The filler writes into an `emptyDir`, which counts as the pod's own ephemeral storage:

```sh
kubectl create ns c5
for p in filler bystander; do
kubectl apply -f - <<EOF
apiVersion: v1
kind: Pod
metadata: {name: $p, namespace: c5}
spec:
  nodeSelector: {kubernetes.io/hostname: pair-worker}
  containers:
  - name: c
    image: debian:trixie-slim
    command: ["sleep", "infinity"]
    resources: {requests: {memory: 8Mi}}
    volumeMounts: [{name: scratch, mountPath: /scratch}]
  volumes:
  - name: scratch
    emptyDir: {}
EOF
done
kubectl -n c5 get pods -o wide
```

:white_check_mark: **Expect:** both pods `Running` on `pair-worker`.

### 3. Fill to 5% free

The `emptyDir` sits on the worker's root filesystem, so `df` inside the pod shows the node's disk. Fill it until 5% is left, which is past the 10% threshold but leaves about 1GB:

```sh
kubectl -n c5 exec filler -- sh -c '
  size=$(df -k --output=size /scratch | tail -1)
  avail=$(df -k --output=avail /scratch | tail -1)
  fallocate -l $(( avail - size * 5 / 100 ))K /scratch/fill
  df -h /scratch'
date +%T
```

:white_check_mark: **Expect:** `df` shows the disk about 95% used.

### 4. Watch the condition, the reclaim and the eviction

The kubelet checks every 10 seconds:

```sh
kubectl get node pair-worker -w -o custom-columns=NAME:.metadata.name,DISK:'.status.conditions[?(@.type=="DiskPressure")].status'
kubectl -n c5 get pods -w
kubectl get events -A --field-selector reason=Evicted
ssh zain@10.10.10.131 'sudo journalctl -u kubelet --since "-5min" | grep -i evict'
```

:white_check_mark: **Expect:**

- `DiskPressure` `True`, and the taint `node.kubernetes.io/disk-pressure:NoSchedule` on the node.
- The kubelet log says `Eviction manager: attempting to reclaim` `resourceName="ephemeral-storage"`. It first deletes dead containers and unused images. If that alone got back above 10%, it would log `able to reduce resource pressure without evicting pods`. Unused images are the first casualty, and they never show in the pod list.
- Then `must evict pod(s) to reclaim`, `pods ranked for eviction`, and the **filler** is evicted: status `Failed`, reason `Evicted`, message `The node was low on resource: ephemeral-storage.`
- The bystander keeps running, and stays `Ready` the whole time.

**Why the filler:** the disk ranking is the same three comparators as memory: usage over request, then priority, then usage. Neither pod requested any ephemeral storage, so the one using the most goes first. Critical pods like `kube-proxy` and `kube-flannel` are never candidates.

**Why it isn't graceful:** a hard threshold evicts with a 1-second grace period, whatever the pod's `terminationGracePeriodSeconds`. Only a soft threshold honours the grace period (capped by `evictionMaxPodGracePeriod`).

### 5. Watch the condition clear

```sh
ssh zain@10.10.10.131 'df -h /var/lib/kubelet'
kubectl get node pair-worker -w -o custom-columns=NAME:.metadata.name,DISK:'.status.conditions[?(@.type=="DiskPressure")].status'
```

:white_check_mark: **Expect:** the space comes back once the evicted pod's `emptyDir` is removed. `DiskPressure` returns to `False` about 5 minutes later (`evictionPressureTransitionPeriod`), and the taint goes with it.

### 6. Compare with memory pressure

Put your P6 results beside this run.

:white_check_mark: **Expect:**

- **Both** are ranked by the kubelet with the same comparators, and both default to hard thresholds with a 1-second grace.
- **Memory** has a second actor. Memory taken faster than the kubelet's 10-second poll meets the kernel's OOM killer first, with no ranking and no notice.
- **Disk** has no second actor. Before evicting, the kubelet first deletes images and dead containers. A pod can stay `Ready` right up to its eviction under either kind of pressure.

## Takeaway

> Under disk pressure the kubelet is the only judge: it frees images first, then evicts the biggest user of ephemeral storage. Under memory pressure it races the kernel and can lose.

## Write down

- [ ] The two eviction paths side by side: the signal, the threshold, the actor and the pod's experience for each.
- [ ] Which pod was chosen, and the comparator that chose it.

??? question "Check yourself"
    If the filler had written into a PVC from `local-path` instead of an `emptyDir`, would the kubelet still have evicted it?

    ??? success "Answer"
        Not for that reason. The ranking counts a pod's container writable layers, logs, `emptyDir` and `hostPath` volumes, not its PersistentVolumes. The disk would be just as full, but the filler wouldn't rank as the biggest user. The kubelet would evict other pods one at a time, and none of those evictions would free the space.

## Clean up

```sh
kubectl delete ns c5
ssh zain@10.10.10.131 'df -h /var/lib/kubelet'
```

Check that the disk is back to its baseline. Leave the cluster up for [8.C6](18-chaos-kubelet-restart.md).
