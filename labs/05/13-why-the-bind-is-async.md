<a id="why-the-bind-is-async"></a>
# Pod B is being scheduled while pod A is still being bound

!!! abstract "At a glance"
    **You will learn:** in one scheduler's log, the "attempting to schedule" line for one pod appears **before** the "successfully bound" line of the pod before it. That's not a logging artefact. The scheduling cycle is strictly serial and the binding cycle isn't, so the two overlap by design. The serial part keeps the decisions consistent; the overlapping part stops API latency from setting throughput.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, and you have [the annotated single-pod log](12-one-pod-through-schedule-one.md). `--v=10` goes back on the real scheduler for this lab only.

## Why this matters

[Lab 12](12-one-pod-through-schedule-one.md) put one pod's path on paper. This is what two look like when they're in flight together. The overlap is why [the assumed-pods cache](11-what-assume-buys.md) exists, and it's one of the two reasons a plugin can't keep state in a package variable, which is [the next lab](14-state-without-globals.md).

## Setup

### 1. Put `--v=10` back on, with the backup

Same edit as [lab 12](12-one-pod-through-schedule-one.md). Check disk on `.130` first:

```sh
ssh zain@10.10.10.130 'df -h /'
ssh zain@10.10.10.130 'sudo cp /etc/kubernetes/manifests/kube-scheduler.yaml /root/kube-scheduler.yaml.bak'
ssh zain@10.10.10.130 "sudo sed -i 's|- --leader-elect=true|- --leader-elect=true\n    - --v=10|' /etc/kubernetes/manifests/kube-scheduler.yaml"
kubectl -n kube-system get pod -l component=kube-scheduler -o wide
```

:white_check_mark: **Expect:** the scheduler pod restarts and is `Running`.

### 2. Give yourself a way to read the scheduler's metrics

`kubectl get --raw /metrics` returns the **API server's** metrics, which contain no `scheduler_` series. The scheduler serves its own on `127.0.0.1:10259` on the control-plane node, and asks the API server whether the caller may read `/metrics`. Create a service account bound to the built-in `system:monitoring` role, and a shell function that uses its token:

```sh
kubectl -n kube-system create serviceaccount metrics-reader
kubectl create clusterrolebinding metrics-reader --clusterrole=system:monitoring \
  --serviceaccount=kube-system:metrics-reader
smetrics() { ssh zain@10.10.10.130 "curl -sk -H 'Authorization: Bearer $(kubectl -n kube-system create token metrics-reader)' https://127.0.0.1:10259/metrics"; }
smetrics | grep -c '^scheduler_'
```

:white_check_mark: **Expect:** a count in the hundreds.

:warning: **If you get `403`,** the binding is missing or misspelled. **If you get nothing,** check the scheduler pod is `Running`; it restarted in step 1.

### 3. Record the baseline, and start the capture

```sh
smetrics | grep -E '^scheduler_.*duration_seconds_count' | sort > /tmp/metrics-before.txt
kubectl -n kube-system logs -f -l component=kube-scheduler --tail=0 > /tmp/sched-burst.log &
```

:white_check_mark: **Expect:** a non-empty `/tmp/metrics-before.txt`, and the capture running in the background.

## Steps

### 1. Predict first

In one line: with N pods submitted at once, is the scheduler's total wall time closer to N × (decide + bind), or to N × decide + one bind?

:white_check_mark: **Expect:** one written prediction.

### 2. Submit a burst where every pod fits

```sh
kubectl -n sched-lab create deployment overlap --image=registry.k8s.io/pause:3.9 --replicas=8
sleep 10; kill %1
```

:white_check_mark: **Expect:** eight pods `Running`, and the capture stopped.

### 3. Extract the two lines per pod, sorted by time

Ignore which pod each line belongs to:

```sh
grep -E 'Attempting to schedule pod|Successfully bound pod' /tmp/sched-burst.log \
  | sed -E 's/.*(Attempting|Successfully)[^"]*" pod="([^"]+)".*/\1 \2/' | cat -n
```

:white_check_mark: **Expect:** sixteen numbered lines, an `Attempting` and a `Successfully` for each pod.

**Why the `sed` matches `pod="…"`:** klog's text format writes key-value pairs as `pod="sched-lab/overlap-…"`, after the quoted message.

### 4. Mark every crossing

A crossing is *attempt B* sitting between *attempt A* and *bound A*.

:white_check_mark: **Expect:** crossings on most pods.

### 5. Confirm the serial half is really serial, and find the mechanism

Look for two *attempt* lines with no *bound* line between them. Check whether the second pod's filtering could have started before the first pod's decision was made. Then find the mechanism in code:

```sh
grep -n 'func (sched \*Scheduler) ScheduleOne\|sched.NextPod(\|go func()' pkg/scheduler/schedule_one.go
grep -n 'sched.NextPod = \|UntilWithContext(ctx, sched.ScheduleOne' pkg/scheduler/scheduler.go
```

:white_check_mark: **Expect:** `ScheduleOne` pops one pod with `sched.NextPod` (which is the queue's `Pop`), runs `schedulingCycle` to completion, then starts the binding cycle with `go func()` and returns. `Run` calls `ScheduleOne` in a loop from one goroutine.

**Why:** that's the whole of the serialisation. There's no lock, because there's only one caller. It's why the scheduler can keep an internal cache without locking it against itself during the scheduling cycle, and why the *binding* cycle, which runs concurrently, has to be careful with that cache. [The assumed-pods mechanism](11-what-assume-buys.md) lives on exactly that seam.

### 6. Measure the two halves from the metrics

The decision is `scheduler_scheduling_algorithm_duration_seconds` (filter and score). The bind is `scheduler_framework_extension_point_duration_seconds` with `extension_point="Bind"`:

```sh
smetrics | grep -E '^scheduler_scheduling_algorithm_duration_seconds_(sum|count)|^scheduler_framework_extension_point_duration_seconds_(sum|count)\{extension_point="Bind"'
```

Divide each `_sum` by its `_count` for the mean.

:white_check_mark: **Expect:** a mean bind several times the mean decision.

**Why:** that ratio answers step 1. The total is much closer to N × decide than to N × (decide + bind), and the difference is what the `go` statement bought. Don't use `scheduler_scheduling_attempt_duration_seconds` for the decision: for a scheduled pod it's observed at the end of the binding cycle, so it includes the bind.

:warning: **An honest limitation:** on two nodes with eight pods, filtering and scoring are trivially small, so the ratio exaggerates the bind's share compared with a real cluster. What survives is the *ordering*, which is qualitative and doesn't care about scale.

## Takeaway

> The scheduling cycle is serial by construction (one goroutine calls `ScheduleOne`), and the binding cycle runs beside it. That overlap is why the bind's latency doesn't set throughput.

## Write down

- [ ] Your prediction.
- [ ] The crossing count.
- [ ] The two means and their ratio.
- [ ] The limitation above, in your own words.

## Clean up

```sh
ssh zain@10.10.10.130 'sudo cp /root/kube-scheduler.yaml.bak /etc/kubernetes/manifests/kube-scheduler.yaml'
kubectl -n kube-system get pod -l component=kube-scheduler
kubectl -n sched-lab delete deployment overlap
ssh zain@10.10.10.130 'df -h /'
```

Keep the `metrics-reader` service account and binding: later labs read scheduler metrics the same way, through `smetrics`. The topology stays.

??? info "Resource notes"
    A second `-v=10` capture. The disk warning from [lab 12](12-one-pod-through-schedule-one.md) applies unchanged, and this is the lab that would actually fill `.130`, because a burst at `-v=10` writes far more than one pod does. Check `df -h /` on `.130` before and after.
