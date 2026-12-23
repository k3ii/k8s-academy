<a id="the-metric-is-the-file"></a>
# node-exporter's "available memory" is not the number the kubelet evicts on

!!! abstract "At a glance"
    **You will learn:** the obvious PromQL for "is this node about to evict" is wrong. `node_memory_MemAvailable_bytes` and the kubelet's `memory.available` come from different inputs, differ by hundreds of megabytes on a busy node, and only one of them is compared against your threshold. You'll take both numbers at the same instant and account for the gap.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with [the stack](25-the-stack-that-must-not-be-evicted.md) up and its `/metrics/resource` target `up`. You need [the allocatable arithmetic](17-where-the-ram-went.md) for the threshold.

## Why this matters

This is [the module's write-down](../../phases/06-kubelet-node.md#m6-6), done as a disagreement rather than a query. The default node-exporter memory panel is what everyone builds first, and on a node with warm page cache it says "plenty of memory" while the kubelet is evicting. [The next lab](27-an-eviction-as-a-slope.md) graphs the honest version against a real eviction.

## Steps

### 1. Read where each number comes from

In the kubelet: `makeSignalObservations` in `pkg/kubelet/eviction/helpers.go` calls `makeMemoryAvailableSignalObservation` in `helpers_others.go`. Find which summary API fields become `memory.available`. Then find how those fields are computed in `pkg/kubelet/stats/helper.go`.

In node-exporter: it reads `/proc/meminfo` and exports the fields verbatim. That's [the ecosystem note's claim](../../phases/06-kubelet-node.md#ecosystem) that the metric *is* the file.

:white_check_mark: **Expect:** `memory.available` is the summary's `node.memory.availableBytes`, which is the root cgroup's limit (the machine's memory) minus its `workingSetBytes`. node-exporter's number is the kernel's `MemAvailable` estimate.

### 2. Take all three numbers within a few seconds

```sh
ssh zain@10.10.10.131 'grep -e MemTotal -e MemFree -e MemAvailable -e "^Cached" /proc/meminfo'
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/stats/summary" \
  | jq '.node.memory | {availableBytes, usageBytes, workingSetBytes, rssBytes}'
ssh zain@10.10.10.131 'cat /sys/fs/cgroup/memory.stat | grep -e "^anon " -e "^inactive_file" -e "^active_file" -e "^file "'
```

:white_check_mark: **Expect:** `MemAvailable` and `availableBytes` don't match.

### 3. Account for the gap

Write the arithmetic that gets from one to the other, using the cgroup numbers from step 2.

:white_check_mark: **Expect:** `usageBytes` ≈ `anon + file`, `workingSetBytes` ≈ `usageBytes − inactive_file`, and `availableBytes` = `MemTotal − workingSetBytes`, each to within a few MB.

**Why `anon + file`:** on cgroup v2 the root cgroup has no `memory.current`, so the runtime library builds the root's usage from its `memory.stat`. The kernel's estimate and the kubelet's disagree about page cache: `MemAvailable` counts most of the file cache as available, and the kubelet's working set excludes only the *inactive* part. Both are defensible. That's why this is a gap to explain, not a bug to report.

### 4. Write the wrong query, then the honest one

The wrong one, kept for comparison:

```promql
node_memory_MemAvailable_bytes
```

The honest one, built from what the kubelet actually compares: node capacity minus the kubelet's node working set, from its `/metrics/resource` endpoint:

```promql
node_memory_MemTotal_bytes - on(node) node_memory_working_set_bytes
```

That join will probably fail the first time, because the two series come from different scrape jobs with different labels. **Fixing it is part of the lab.** Find the label they share. If there is none, make one with `label_replace`.

:white_check_mark: **Expect:** your fixed expression returns one series for `pair-worker`, close to `availableBytes` from step 2. Check that before you trust it.

### 5. Turn it into the alerting expression

Available memory approaching the configured hard threshold:

```promql
(<your honest expression>) < 300 * 1024 * 1024
```

:white_check_mark: **Expect:** no result on an idle node. It returns a series only when the node is within 300Mi.

### 6. Make the two numbers move apart

Run both queries while the node is idle. Then read a large set of files on the worker **twice**. The first read puts the pages on the inactive list; the second promotes them to active, which is the part the kubelet counts:

```sh
ssh zain@10.10.10.131 'for i in 1 2; do sudo find /var/lib/containerd -type f -exec cat {} + > /dev/null; done'
```

Re-run both queries.

:white_check_mark: **Expect:** the two agree within a few tens of MB on the idle node, then diverge sharply once the cache is warm. **The obvious query says there is plenty of memory at the moment the kubelet starts evicting.**

**Why:** this is the finding the lab exists for. The dashboard everyone builds from the default node-exporter panel doesn't predict eviction on the node it is drawn for. Your honest expression tracks `availableBytes` closely enough to alert on.

## Takeaway

> Alert on what the kubelet compares: capacity minus working set. `MemAvailable` is the kernel's opinion, and the kubelet doesn't share it.

## Write down

- [ ] The three numbers at one instant, with the arithmetic that reconciles them.
- [ ] Both PromQL expressions. Keep the honest one: [the next lab](27-an-eviction-as-a-slope.md) graphs it.
- [ ] One sentence on which file each side reads.

## Clean up

Nothing was created. **The topology stays.**
