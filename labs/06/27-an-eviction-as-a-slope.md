<a id="an-eviction-as-a-slope"></a>
# The same eviction you already caused, this time as four lines on one graph

!!! abstract "At a glance"
    **You will learn:** an eviction read in a log is a moment. Read on a time series it is a *shape*: an approach with a slope you could have extrapolated, a decision, a discontinuity, and a recovery. Everything the log told you is on the graph, plus two things the log couldn't: how long the node was in trouble, and what the recovery looks like.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with [the stack](25-the-stack-that-must-not-be-evicted.md) up and the worker on its **default** eviction threshold. You need [the honest expression](26-the-metric-is-the-file.md) and [the eviction you drove in lab 12](12-an-eviction-you-configured.md).

## Why this matters

This is the lab 12 eviction, instrumented. That's why the phase puts observability last rather than first: you already know what happens, so the graph can only add to it. The default threshold is small, so the approach takes several minutes, and a long approach is what makes a slope readable.

## Setup

### 1. Build one panel with four series

On one axis, before you start anything:

1. your honest available-memory expression for `pair-worker`;
2. a horizontal line at the node's configured hard threshold, from `kubectl get --raw "/api/v1/nodes/pair-worker/proxy/configz" | jq '.kubeletconfig.evictionHard'`;
3. `container_memory_working_set_bytes` for the hog pod;
4. `kube_pod_container_status_restarts_total` and `kube_pod_status_phase{phase="Failed"}` for the namespace.

:white_check_mark: **Expect:** a flat available-memory line well above a threshold line at `100Mi`.

## Steps

### 1. Start the climber

```sh
kubectl create ns slope
kubectl -n slope apply -f - <<'EOF2'
apiVersion: v1
kind: Pod
metadata: {name: climber}
spec:
  nodeName: pair-worker
  containers:
  - name: c
    image: busybox:1.36
    command: ["sh","-c","i=0; while true; do dd if=/dev/zero of=/fill/$i bs=1M count=16 2>/dev/null; i=$((i+1)); sleep 10; done"]
    volumeMounts: [{name: fill, mountPath: /fill}]
  volumes: [{name: fill, emptyDir: {medium: Memory}}]
EOF2
```

Then leave it alone and watch the graph.

:white_check_mark: **Expect:** a clean ramp down in available memory, at about 1.6 MB/s (16MB every 10s into a memory-backed volume).

### 2. Extrapolate the crossing

Once the slope is steady, extend it by eye or by arithmetic to the threshold line, and write down the predicted time.

:white_check_mark: **Expect:** a predicted wall-clock time, minutes ahead.

### 3. Record the eviction

When it fires, note the wall-clock time. Then collect the kubelet's side:

```sh
ssh zain@10.10.10.131 'sudo journalctl -u kubelet --since "-15 min" -o short-precise | grep -i -e eviction -e reclaim'
kubectl -n slope get pod climber -o jsonpath='{.status.phase}{"\t"}{.status.reason}{"\n"}'
```

:white_check_mark: **Expect:**

- `Failed` and `Evicted` for the pod, and the hog's series dropping to zero.
- The kubelet's log timestamp falls **before** the crossing shows on the graph.
- `kube_pod_status_phase{phase="Failed"}` goes to 1 and **stays there**, because [the evicted pod's corpse is retained](12-an-eviction-you-configured.md).

**Why the graph lags:** the graph is at least one scrape behind the decision. That's 30s for most jobs, 10s for the kubelet's cAdvisor and resource endpoints in this chart. That lag is why a dashboard is a poor incident *detector* and a good incident *explanation*. Write it in exactly those words. And on a real cluster, the `Failed` series climbing over days is the signature of a node quietly evicting on a schedule nobody has looked at.

### 4. Read the two things the log couldn't tell you

Line up three timestamps: your extrapolated crossing, the crossing on the graph, and the kubelet's log line. Then look at the recovery.

:white_check_mark: **Expect:**

- **How long the node was in trouble.** The slope was "obviously heading for the threshold" minutes before it crossed. That interval is the whole window in which a human or an autoscaler could have acted.
- **What the recovery looks like.** Available memory doesn't return to the threshold. It jumps by about the evicted pod's whole working set, the tmpfs it filled, far past threshold plus `evictionMinimumReclaim` (unset by default). Then it may drift down again as page cache refills. That second decay is not a second problem, and telling the two apart on a graph is a skill the log can't teach.

## Takeaway

> A log tells you when the kubelet decided. A graph tells you how long it was coming, and what the node looked like after.

## Write down

- [ ] The annotated screenshot, or the four queries with the three timestamps.
- [ ] The measured slope, and the extrapolated crossing against the real one.
- [ ] The size of the jump, compared with the pod's working set and with `evictionMinimumReclaim`.

That closes [module 6.6's write-down](../../phases/06-kubelet-node.md#m6-6) and [objective 7](../../phases/06-kubelet-node.md#objectives).

## Clean up

```sh
kubectl delete ns slope
kubectl get node pair-worker -o jsonpath='{.status.conditions[?(@.type=="MemoryPressure")].status}{"\n"}'
```

Wait for `False` before moving on. It can take up to five minutes, the default `evictionPressureTransitionPeriod`. **The topology stays.** [6.C4](28-6c4-disk-pressure-cascade.md) needs the same dashboard.

??? info "Resource notes"
    One hog on the worker, bounded by the node's default eviction threshold. The recorder is safely on the other guest [by construction](25-the-stack-that-must-not-be-evicted.md). Chaos Mesh's pods do share the worker. They stay under their memory requests, so the BestEffort climber, which exceeds its zero request, ranks ahead of them and is the victim. Prometheus's 2h retention covers the whole run. To keep the graph, export the panel rather than extending retention.
