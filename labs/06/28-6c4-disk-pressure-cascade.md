<a id="6c4-disk-pressure-cascade"></a>
# 6.C4 — Fill the disk and watch the kubelet try three things before it evicts anyone

!!! abstract "At a glance"
    **You will learn:** disk-pressure eviction is not memory eviction with a different signal. For disk, the kubelet has reclaim actions that memory doesn't have. It takes them first, and only when they're exhausted does it rank pods. So the disk cascade has a preamble the memory path lacks.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with [the stack](25-the-stack-that-must-not-be-evicted.md) up. The worker's 20G disk is the subject. You need [the ranking](11-synchronize-and-the-ranking.md) for the comparators, [the slope](27-an-eviction-as-a-slope.md) for the dashboard, and [lab 10's fourth question](10-the-signals-before-the-code.md), which asked what disk reclaim has that memory reclaim doesn't.

## Why this matters

This is [drill 6.C4](../../phases/06-kubelet-node.md#chaos). It is deliberately the last drill, because **it is only legible on a time series**. The fault is `dd`, with no chaos tooling: it's more precise than anything a tool would inject here.

## Setup

### 1. Find out whether this node has two disk signals

Do this before you design an experiment around them:

```sh
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/stats/summary" \
  | jq '{nodefs: .node.fs, imagefs: .node.runtime.imageFs}'
ssh zain@10.10.10.131 'df -h /var/lib/kubelet /var/lib/containerd /'
```

:white_check_mark: **Expect:** `nodefs` and `imagefs` with the same capacity and availability, and `df` showing all three paths on the same filesystem. On this node they are one device.

**Why it matters:** the two thresholds then watch one disk, and the stricter one governs. By default that's `imagefs.available<15%` (about 3GB free on 20G), ahead of `nodefs.available<10%` (about 2GB). The separate `imagefs` signal only earns its keep on a node where the image store has its own disk. **Don't add a disk to chase the distinction.** The cascade is fully observable as it is, and the honest note is worth more than the second device.

### 2. Add two panels to the dashboard

`node_filesystem_avail_bytes` for the worker's root filesystem, and the kubelet's eviction counter. Restart the port-forward from [lab 25](25-the-stack-that-must-not-be-evicted.md) if you stopped it, then find the counter's name:

```sh
kubectl -n monitoring port-forward svc/kps-kube-prometheus-stack-prometheus 9090:9090 &
curl -s localhost:9090/api/v1/label/__name__/values | jq -r '.data[]' | grep evict
```

:white_check_mark: **Expect:** `kubelet_evictions` (or `kubelet_evictions_total`, depending on the scrape format), a counter with an `eviction_signal` label. Graph it by signal.

### 3. Give the kubelet something to garbage-collect

So the preamble has material to work with:

```sh
for i in busybox:1.35 busybox:1.34 alpine:3.20 alpine:3.19 nginx:1.27 nginx:1.26; do
  ssh zain@10.10.10.131 "sudo crictl pull $i"
done
ssh zain@10.10.10.131 'sudo crictl images | wc -l'
```

Wait two minutes before the next step. The kubelet won't delete an image it first saw less than `imageMinimumGCAge` (2m by default) ago.

:white_check_mark: **Expect:** six more images than before.

## Steps

### 1. Start two pods that fill the disk at different rates

`greedy` writes 512MB every 10 seconds and has no ephemeral-storage request. `modest` writes 256MB once and requests 1Gi. That gives the ranking a decision to make:

```sh
kubectl create ns disk
kubectl -n disk apply -f - <<'EOF2'
apiVersion: v1
kind: Pod
metadata: {name: greedy}
spec:
  nodeName: pair-worker
  containers:
  - name: c
    image: busybox:1.36
    command: ["sh","-c","i=0; while true; do dd if=/dev/zero of=/data/$i bs=1M count=512 2>/dev/null; i=$((i+1)); sleep 10; done"]
    volumeMounts: [{name: d, mountPath: /data}]
  volumes: [{name: d, emptyDir: {}}]
---
apiVersion: v1
kind: Pod
metadata: {name: modest}
spec:
  nodeName: pair-worker
  containers:
  - name: c
    image: busybox:1.36
    command: ["sh","-c","dd if=/dev/zero of=/data/one bs=1M count=256 2>/dev/null; sleep infinity"]
    volumeMounts: [{name: d, mountPath: /data}]
    resources: {requests: {ephemeral-storage: 1Gi}}
  volumes: [{name: d, emptyDir: {}}]
EOF2
```

:white_check_mark: **Expect:** both pods `Running`, and `node_filesystem_avail_bytes` falling in steps.

### 2. Watch four things

`df` on the node and `crictl images | wc -l` (the commands from setup), plus the node's `DiskPressure` condition and the kubelet's log:

```sh
kubectl get node pair-worker -w -o custom-columns=NAME:.metadata.name,DISK:'.status.conditions[?(@.type=="DiskPressure")].status'
ssh zain@10.10.10.131 'sudo journalctl -u kubelet -f | grep --line-buffered -i -e "unused images" -e "disk" -e eviction'
```

:white_check_mark: **Expect:** the preamble first. As the threshold approaches, the kubelet logs `Disk usage on image filesystem is over the high threshold` (periodic image GC, at `imageGCHighThresholdPercent` 85%, the same point as 15% free), then `Eviction manager: attempting to reclaim` with `ephemeral-storage` and `Attempting to delete unused images`. **Dead containers, then unused images,** go before any running pod. `crictl images | wc -l` drops.

**Why:** that's the answer to lab 10's fourth question, arriving as an observation. It's why a node under disk pressure can recover with no workload impact at all. The memory path can never do that: there's no such thing as an unused megabyte of RAM the kubelet may reclaim on your behalf.

### 3. See the victim chosen

Let `greedy` keep writing after the images are gone.

:white_check_mark: **Expect:** `DiskPressure=True`, and `greedy` evicted, not `modest`.

**Why:** not because `greedy` wrote more in absolute terms, but because it has **no ephemeral-storage request**, so it exceeds its request by everything it has written. `modest` is under its 1Gi request. Check this against the comparator sequence you wrote down. If `modest` had gone first you'd need a different explanation. Giving it a request is what makes the two candidate explanations disagree.

### 4. Watch the node stop taking pods, and recover

```sh
kubectl get node pair-worker -o jsonpath='{range .spec.taints[*]}{.key}:{.effect}{"\n"}{end}'
```

:white_check_mark: **Expect:** `node.kubernetes.io/disk-pressure:NoSchedule`, added by the same node lifecycle controller that added [6.C2's](22-6c2-the-kubelet-stops-the-pods-do-not.md) taints. It clears slowly, five minutes after the pressure ends (`evictionPressureTransitionPeriod`).

## Takeaway

> Under disk pressure the kubelet cleans up before it kills. Under memory pressure it has nothing to clean.

## Write down

- [ ] The timeline against the graph: image GC starting, images deleted, threshold crossed, taint, victim, recovery.
- [ ] The reclaim actions in order, and the comparator that chose the victim.
- [ ] Whether this node has one disk signal or two. [The chaos table's 6.C4 row](../../phases/06-kubelet-node.md#chaos) asks for the ranking and the threshold that fired.

## Clean up

```sh
kubectl delete ns disk
ssh zain@10.10.10.131 'df -h /; sudo crictl images | wc -l'
kubectl get node pair-worker -o jsonpath='{range .status.conditions[*]}{.type}={.status}{"\n"}{end}'
```

Expect every condition `False` except `Ready` (allow the five-minute transition period), and the disk back where it started. Stop the port-forward. **The topology stays** for [the capstone](29-the-capstone-trace.md).

??? info "Resource notes"
    **This is the one drill that can damage the guest rather than just stress it, and the threshold itself is the containment.** The default hard thresholds fire with 2–3GB still free on a 20G disk, so `greedy` is stopped well before the filesystem is full. If it isn't, and `df` reaches 100% and containerd starts failing, you've found something worth writing down. Recover with `kubectl delete ns disk`, then `ssh zain@10.10.10.131 'sudo systemctl restart kubelet containerd'`.

    RAM is unchanged at 6.5GB. This drill costs disk, the *other* half of [the one-topology-at-a-time rule](../../strands/lab-topologies.md#ceiling), and it's the only lab in the phase that tests it.
