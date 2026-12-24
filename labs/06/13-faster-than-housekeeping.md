<a id="faster-than-housekeeping"></a>
# The kubelet cannot react before its own timer here, because cgroup v2 has no eventfd to wake it

!!! abstract "At a glance"
    **You will learn:** the eviction manager has two ways to notice memory pressure: a poll every 10 seconds, and an `eventfd` the kernel fires when usage crosses a watermark. The second needs `kernelMemcgNotification: true` **and** cgroup v1. This node has neither, so the poll is the only path. You predict the detection latency from that, and measure it at two allocation speeds.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, worker only. The threshold from [lab 12](12-an-eviction-you-configured.md) must still be on the worker; this lab reuses it.

## Why this matters

[Module 6.3](../../phases/06-kubelet-node.md#m6-3) asks how the kubelet reacts faster than its housekeeping interval. On cgroup v1 the answer is the memcg notifier. On this node the honest answer is that it doesn't, and you prove it with a stopwatch. That latency is what [lab 14](14-evicted-or-oomkilled.md) races against.

## Steps

### 1. Read the two paths

| Item | Answer from it |
|---|---|
| `pkg/kubelet/eviction/memory_threshold_notifier_others.go` and `threshold_notifier_linux.go` (item 13) | The `eventfd` registration: which cgroup file is watched, and where it is written. What does `NewCgroupNotifier` return on cgroup v2? |
| `Start()` in `pkg/kubelet/eviction/eviction_manager.go` | Which config field must be true before any notifier is built, and which signals get one? |
| KEP-4205, PSI (item 14) | What pressure-stall information measures that `memory.available` cannot. Why is "time spent stalled" a different question from "bytes free"? |
| `evictionMonitoringPeriod` in `pkg/kubelet/kubelet.go` | The poll interval `Start()` is given: the number you are about to compare against. |

Then answer the module's question in one sentence, before you run anything.

:white_check_mark: **Expect:**

- the v1 notifier watches `memory.usage_in_bytes` through `cgroup.event_control`;
- on cgroup v2, `NewCgroupNotifier` returns a disabled notifier: "cgroupv2 does not support monitoring cgroup memory thresholds using cgroup.event_control";
- notifiers are built only when `KernelMemcgNotification` is true (default `false`), and only for `memory.available` and `allocatableMemory.available`;
- `evictionMonitoringPeriod` is 10 seconds.

**Why:** the poll is not tied to cAdvisor's 10-second housekeeping. Each pass asks for fresh node stats. The one faster path that is left: after an eviction, the loop runs again as soon as the pod is cleaned up, without sleeping.

### 2. Check which path this node has

```sh
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/configz" | jq '.kubeletconfig.kernelMemcgNotification'
ssh zain@10.10.10.131 'stat -fc %T /sys/fs/cgroup'
ssh zain@10.10.10.131 'ls /sys/fs/cgroup/memory.pressure /sys/fs/cgroup/kubepods.slice/memory.* 2>/dev/null; \
  sudo ls -l /proc/$(pidof kubelet)/fd | grep -c eventfd'
```

:white_check_mark: **Expect:**

- `null` or `false`: the notifier is off;
- `cgroup2fs`: even turned on, it would be the disabled stub;
- no `memory.usage_in_bytes` or `cgroup.event_control` in `kubepods.slice`, only v2 files such as `memory.max` and `memory.pressure`.

**Why:** any `eventfd` count you see belongs to something else, such as the Go runtime's own poller. None is a memory watermark.

### 3. Read the kernel's pressure numbers at idle

```sh
ssh zain@10.10.10.131 'cat /proc/pressure/memory; cat /sys/fs/cgroup/kubepods.slice/memory.pressure'
```

:white_check_mark: **Expect:** `some` and `full` lines with `avg10`, `avg60` and `avg300` near zero. That is your baseline.

:warning: **If `cat` says `Operation not supported`,** PSI is built into the kernel but switched off at boot. Debian has shipped kernels that way. Record that; it answers step 6 for this node.

### 4. Predict, then measure the first latency

Predict the gap between `memory.available` crossing `700Mi` and the kubelet's first eviction line, for a poller and for a notifier.

Re-run the slow hog from [lab 12](12-an-eviction-you-configured.md) (`kubectl create ns evict` and the same manifest). Sample memory every second on the worker:

```sh
ssh zain@10.10.10.131 'while :; do printf "%s %s\n" "$(date +%T)" \
  "$(awk "/MemAvailable/ {print \$2}" /proc/meminfo)"; sleep 1; done' | tee /tmp/avail.log
```

When the pod is evicted, find the kubelet's timestamp:

```sh
ssh zain@10.10.10.131 'sudo journalctl -u kubelet --since "-5 min" -o short-precise | grep -i "attempting to reclaim"'
```

:white_check_mark: **Expect:** a gap anywhere from 0 to about 10 seconds between the second `MemAvailable` drops below `700Mi` (716800 kB) and the log line.

:warning: **`MemAvailable` from `/proc/meminfo` will disagree with the kubelet's own `memory.available`,** so your crossing second is approximate. Use the `available:` value in the eviction message to see by how much. Don't fix it yet: [lab 26](26-the-metric-is-the-file.md) is where that disagreement becomes the finding.

### 5. Measure again, slower

Wait for `MemoryPressure` to go `False`, then delete the evicted pod and run it again with `sleep 20` between steps instead of `sleep 5`:

```sh
kubectl -n evict delete pod slow-hog
```

Repeat the sampling and the log check from step 4.

:white_check_mark: **Expect:** another gap between 0 and about 10 seconds, unrelated to the first.

**Why:** a watermark notifier would give a small gap at any approach speed. A poller gives a gap spread across one interval. If either of your two gaps is more than a couple of seconds, the kubelet was polling.

### 6. Is PSI a signal here, or only a file?

```sh
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/configz" | jq '.kubeletconfig.featureGates'
grep -rn 'PSI' ~/src/kubernetes/pkg/features/kube_features.go
grep -rn 'PSI' ~/src/kubernetes/pkg/kubelet/eviction/
```

:white_check_mark: **Expect:**

- `null` from `configz`, because it lists only gates set explicitly;
- `KubeletPSI` beta and on by default since 1.34, so the kubelet *reports* PSI in its stats;
- one hit in `eviction/`: a comment saying the kubelet *should* use PSI on cgroup v2 "long term".

**Why:** on this node, pressure is something the kubelet reports but doesn't act on. "The kernel offers this", "the kubelet reports this" and "the kubelet acts on this" are three different claims, and they are often confused.

## Takeaway

> On cgroup v2 the eviction manager is a 10-second poller. Nothing in the kernel wakes it early.

## Write down

- [ ] The two measured gaps.
- [ ] The poll interval, with its citation.
- [ ] The cgroup file the v1 notifier watches, and the line that disables it on v2.
- [ ] Your one-sentence answer from before the run, marked right or wrong.

## Clean up

```sh
kubectl delete ns evict
```

Stop the sampling loop. **Leave the kubelet configuration in place.** **The topology stays.**

??? info "Resource notes"
    The same contained hog as [lab 12](12-an-eviction-you-configured.md), run twice. No change to the 6.5GB steady state.
