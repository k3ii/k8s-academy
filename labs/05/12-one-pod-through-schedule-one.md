<a id="one-pod-through-schedule-one"></a>
# One pod, at `-v=10`, mapped line by line onto `schedule_one.go`

!!! abstract "At a glance"
    **You will build:** the log of one pod's scheduling attempt from the real scheduler at maximum verbosity, with every line attributed to a function in `pkg/scheduler/schedule_one.go` or to a plugin, `file:line` beside it.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up. You have [the call path](01-the-sig-tour-in-call-order.md) and [the default plugin set](04-what-actually-runs-by-default.md). This lab edits the control-plane node's static pod manifest.

## Why this matters

`schedule_one.go` is about 46 KB at v1.35.0, too long to read straight through. [The area is explicit](../../strands/source-reading.md#area-3-scheduler) that the way in is a log line looked up in the file, and this lab produces those lines. The timestamps also give you the phase's only free latency measurement of a real scheduling cycle. [Lab 13](13-why-the-bind-is-async.md) builds on this log.

## Setup

### 1. Back up the manifest and raise the scheduler's verbosity

This restarts the real scheduler:

```sh
ssh zain@10.10.10.130 'sudo cp /etc/kubernetes/manifests/kube-scheduler.yaml /root/kube-scheduler.yaml.bak'
ssh zain@10.10.10.130 "sudo sed -i 's|- --leader-elect=true|- --leader-elect=true\n    - --v=10|' /etc/kubernetes/manifests/kube-scheduler.yaml"
kubectl -n kube-system get pod -l component=kube-scheduler -o wide
```

:white_check_mark: **Expect:** the `kube-scheduler` pod restarts and is `Running` again within a minute.

**Why the backup isn't optional:** at `-v=10` this scheduler writes tens of megabytes a minute. The file you restore from is all that stands between you and a full root filesystem on `.130`.

## Steps

### 1. Capture the log while exactly one pod is scheduled

```sh
kubectl -n kube-system logs -f -l component=kube-scheduler --tail=0 > /tmp/sched-v10.log &
sleep 3
kubectl -n sched-lab run one --image=registry.k8s.io/pause:3.9 --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"pause","image":"registry.k8s.io/pause:3.9","resources":{"requests":{"cpu":"100m"}}}]}}'
sleep 5; kill %1
wc -l /tmp/sched-v10.log
```

:white_check_mark: **Expect:** `pod/one created`, and a line count that's large for eight seconds of one idle scheduler. Most of it isn't about your pod.

### 2. Cut it down to the one pod

```sh
grep -n 'sched-lab/one\|"one"' /tmp/sched-v10.log
```

:white_check_mark: **Expect:** a short sequence that starts with `"Attempting to schedule pod" pod="sched-lab/one"` and ends with `"Successfully bound pod to node"`.

### 3. Annotate every line with where it's emitted

For each distinct message, find the source line:

```sh
grep -rn '"Attempting to schedule pod"\|"Successfully bound pod to node"' pkg/scheduler/
```

Do that for every line, in order. Where a message comes from a plugin rather than `schedule_one.go`, name the plugin and the extension point. You have [the mapping](04-what-actually-runs-by-default.md) for that.

:white_check_mark: **Expect:** both messages are in `schedule_one.go`: "Attempting" in `ScheduleOne`, before the scheduling cycle starts, and "Successfully bound" in `bindingCycle`. Every line in your log has a `file:line`.

### 4. Mark the phases and the cycle boundary

Answer the module's question from the annotated log, not the source: **between "attempting" and "successfully bound", how many distinct phases can you name, and where does each end?** Mark where [the cycle boundary you drew](03-two-cycles-not-one.md) actually falls.

:white_check_mark: **Expect:** a short sequence for one pod, a few dozen lines even at `-v=10`. A minority are the framework; most are the informer and client machinery underneath it.

### 5. Read the gaps, and what the log doesn't say

Look at the timestamps. Then count how many of the roughly twenty default plugins produce a line at all.

:white_check_mark: **Expect:**

- The largest gap is the bind, a large multiple of everything before it. That's the measured justification for the design in [KEP-624](03-two-cycles-not-one.md), not the argued one.
- Most plugins are silent.

**Why:** a plugin that filters nothing out logs nothing. **The log shows you the plugins that had an opinion, not the plugins that ran.** That's the easiest way to misread a scheduler log.

## Takeaway

> A scheduler log shows the plugins that had an opinion, not the plugins that ran, and the longest wait in a cycle is the bind.

## Write down

- [ ] The annotated log, with `file:line` per line.
- [ ] The phase boundaries.
- [ ] The bind gap in milliseconds.

## Clean up

Restore the manifest now, not at the end of the module, and confirm the scheduler came back:

```sh
ssh zain@10.10.10.130 'sudo cp /root/kube-scheduler.yaml.bak /etc/kubernetes/manifests/kube-scheduler.yaml'
kubectl -n kube-system get pod -l component=kube-scheduler
ssh zain@10.10.10.130 'df -h /'
kubectl -n sched-lab delete pod one
```

Keep `/tmp/sched-v10.log`; [the next lab](13-why-the-bind-is-async.md) takes a second capture and compares. The topology stays.

??? info "Resource notes"
    `-v=10` on a static pod writes to the node's disk through the container runtime's log rotation. `pair`'s control-plane node has room for a few minutes of this, not an afternoon. No build, no memory change: 7.5GB total.
