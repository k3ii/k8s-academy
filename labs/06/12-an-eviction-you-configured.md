<a id="an-eviction-you-configured"></a>
# Set the threshold yourself, cross it on purpose, read the decision back

!!! abstract "At a glance"
    **You will learn:** every step `synchronize()` takes shows up in the kubelet's log, the node's events and the pod's status, in the order you read it in the source. The eviction you get is the one *you* configured, down to which pod goes.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. Have [your comparator pseudocode](11-synchronize-and-the-ranking.md) open; you are scoring it. Only the worker `.131` is reconfigured. The control plane keeps its defaults, so the contrast stays available.

    **Keep it running:** the kubelet configuration from Setup. [Labs 13](13-faster-than-housekeeping.md) and [14](14-evicted-or-oomkilled.md) drive the same threshold.

## Why this matters

[Lab 11](11-synchronize-and-the-ranking.md) put the decision on paper. Here you make the kubelet take it on a 2048MB worker, where an eviction takes minutes to produce. The pod that is evicted stays behind as evidence, which no other way of ending a pod does.

## Setup

### 1. Reconfigure the worker's kubelet

```sh
ssh zain@10.10.10.131 'sudo cp /var/lib/kubelet/config.yaml /var/lib/kubelet/config.yaml.orig'
ssh zain@10.10.10.131 'sudo sed -i "/^evictionPressureTransitionPeriod:/d" /var/lib/kubelet/config.yaml
sudo tee -a /var/lib/kubelet/config.yaml >/dev/null <<EOF2
evictionHard:
  memory.available: "700Mi"
  nodefs.available: "10%"
  imagefs.available: "15%"
  nodefs.inodesFree: "5%"
  imagefs.inodesFree: "5%"
evictionPressureTransitionPeriod: "30s"
evictionMinimumReclaim:
  memory.available: "100Mi"
EOF2
sudo systemctl restart kubelet'
kubectl get node pair-worker -o jsonpath='{.status.conditions[?(@.type=="MemoryPressure")]}{"\n"}' | jq
```

:white_check_mark: **Expect:** `MemoryPressure` `False`, and the worker `Ready`.

:warning: **If `MemoryPressure` goes `True` before any hog runs,** the worker had less than 700Mi free to begin with. Chaos Mesh's controller, DNS server and daemon all run on the worker (about 326Mi of requests), so check `kubectl describe node pair-worker` and what is running there before you go on.

**Why:** `700Mi` on a 2048MB node is aggressive on purpose. It leaves a few hundred MB above the system daemons and Chaos Mesh, so the manager fires while the node is still healthy, long before the kernel has an opinion. The `sed` removes kubeadm's own `evictionPressureTransitionPeriod: 0s` line, so the key isn't defined twice. The other four thresholds are the shipped defaults, written out because setting any `evictionHard` entry sets every unlisted one to zero.

### 2. Confirm the kubelet took the whole block

```sh
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/configz" | jq '.kubeletconfig | {evictionHard, evictionMinimumReclaim, evictionPressureTransitionPeriod}'
```

:white_check_mark: **Expect:** `memory.available: 700Mi`, the minimum reclaim of `100Mi`, and `30s`. Don't assume; read it back.

## Steps

### 1. Start a slow allocator

It has no limits, so it is BestEffort. It writes into a memory-backed `emptyDir`, so it grows in 32MB steps you can watch:

```sh
kubectl create ns evict
kubectl -n evict apply -f - <<'EOF2'
apiVersion: v1
kind: Pod
metadata: {name: slow-hog}
spec:
  nodeName: pair-worker
  containers:
  - name: c
    image: busybox:1.36
    command: ["sh","-c","i=0; while true; do dd if=/dev/zero of=/fill/$i bs=1M count=32 2>/dev/null; i=$((i+1)); sleep 5; done"]
    volumeMounts: [{name: fill, mountPath: /fill}]
  volumes:
  - name: fill
    emptyDir: {medium: Memory}
EOF2
```

:white_check_mark: **Expect:** `slow-hog` `Running` on `pair-worker`.

### 2. Watch three things at once

In one shell:

```sh
kubectl get node pair-worker -w -o custom-columns=NAME:.metadata.name,MEM:'.status.conditions[?(@.type=="MemoryPressure")].status'
```

In a second, on the worker:

```sh
sudo journalctl -u kubelet -f | grep -i -e eviction -e threshold -e 'attempting to reclaim'
```

In a third:

```sh
kubectl -n evict get pods -w
```

:white_check_mark: **Expect:** after a few minutes, `Eviction manager: attempting to reclaim` in the log, `MemoryPressure` going `True`, and `slow-hog` going `Failed`, all within about ten seconds of each other. The node status is posted every 10 seconds, so the condition can land just after the pod dies.

### 3. Collect the evidence

```sh
kubectl -n evict get pod slow-hog -o jsonpath='{.status.phase}{"\t"}{.status.reason}{"\t"}{.status.message}{"\n"}'
kubectl -n evict get events --sort-by=.lastTimestamp | tail -10
kubectl get node pair-worker -o jsonpath='{range .status.conditions[*]}{.type}={.status} {.reason}{"\n"}{end}'
```

:white_check_mark: **Expect:**

- `Failed`, `Evicted`, and a message of the form `The node was low on resource: memory. Threshold quantity: 700Mi, available: …. Container c was using …, request is 0, has larger consumption of memory.`;
- an `Evicted` event on the pod;
- `MemoryPressure=True` with reason `KubeletHasInsufficientMemory`.

**Why:** **the pod object stays.** It is not deleted, which makes eviction forensically different from every other way a pod ends. A controller-owned pod would already have a replacement, while this one sits there holding its own explanation.

### 4. Match the log to the source

Take the kubelet log lines in sequence and match each to the step in `synchronize()` that emitted it, with its `file:line`.

:white_check_mark: **Expect:** at the default log level, `attempting to reclaim`, `must evict pod(s) to reclaim`, `pods ranked for eviction` (the ranking), `pod is evicted successfully` (the single pod), then `pods evicted, waiting for pod to be cleaned up`. Exactly **one** pod evicted per pass.

**Why:** the observed value and the threshold are logged only at `--v=3`. At the default level you read them from the eviction message in step 3, which `evictionMessage` builds from the same observation.

### 5. Watch the condition clear

Keep the node watch running after the pod is gone.

:white_check_mark: **Expect:** `MemoryPressure` stays `True` for at least 30 seconds after memory comes back. That is the `evictionPressureTransitionPeriod` you configured: a flap damper, and the reason a node can report pressure it no longer has.

**Why:** available memory ends well above 700Mi + 100Mi, because one pod freed all of it. `evictionMinimumReclaim` decides when the kubelet *stops* evicting: the threshold counts as resolved only above 800Mi. With one large hog, the first eviction already clears that. You'd see it at work only with several smaller pods. That is [lab 10's](10-the-signals-before-the-code.md) second question, answered.

## Takeaway

> An eviction is a decision you can read back: the log names the steps, and the dead pod keeps the numbers.

## Write down

[The module's write-down](../../phases/06-kubelet-node.md#m6-3), each with a citation into `eviction_manager.go`, `helpers.go` or `defaults_linux.go`:

- [ ] The signal, the configured threshold, and the observed value at the crossing.
- [ ] The victim, and the comparator that chose it.
- [ ] Your lab 10 answers, scored.

## Clean up

```sh
kubectl delete ns evict
```

**Leave the kubelet configuration in place.** [Labs 13](13-faster-than-housekeeping.md) and [14](14-evicted-or-oomkilled.md) both drive this same threshold, and [lab 20](20-the-node-refuses-what-the-scheduler-allowed.md) restores it. **The topology stays.**

??? info "Resource notes"
    The hog is capped by the node, not by you. `emptyDir: {medium: Memory}` with no `sizeLimit` grows until the kubelet stops it. On a 2048MB worker that is the whole point, and it stays inside that guest. **This is the lab where the cramped lab is the instrument.** On a 32GB node you would wait a very long time for the same lesson. `pair` at 5.0GB plus `forge` at 1536MB is unchanged at 6.5GB against [the ceiling](../../strands/lab-topologies.md#ceiling).
