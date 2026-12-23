<a id="watch-a-pod-move"></a>
# A pod moving between queues, timed against your own prediction

!!! abstract "At a glance"
    **You will learn:** the scheduler exposes which queue every pending pod is in as a metric. A pod moves from the unschedulable set to running **within a second or two** of the cluster event that makes it schedulable. That's hundreds of times faster than the periodic flush, which proves the event path is the mechanism and the flush is the net.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with the `sched-lab` namespace. You need [the state machine and the three predictions](19-three-queues-and-two-exits.md); this lab scores the first and third.

    **Keep it running:** `ballast` at 1 replica and `waiter` running. Lab 21 uses them.

## Why this matters

[Lab 19](19-three-queues-and-two-exits.md) gave you two exits from `unschedulablePods` on paper. Here you watch both on a live cluster, from the scheduler's own accounting rather than from pod phases. The event label you capture is the subject of [lab 23](23-the-hint-that-decides-a-retry.md).

## Setup

### 1. Define the metrics helper

`kubectl get --raw /metrics` returns the **API server's** metrics, with no `scheduler_*` series in it. The scheduler serves its own on port 10259 of the control-plane node. Use the helper from [lab 13](13-why-the-bind-is-async.md), which reads them with the `kube-system/metrics-reader` service account created there:

```sh
smetrics() { ssh zain@10.10.10.130 "curl -sk -H 'Authorization: Bearer $(kubectl -n kube-system create token metrics-reader)' https://127.0.0.1:10259/metrics"; }
smetrics | grep -E '^scheduler_pending_pods'
```

:white_check_mark: **Expect:** `scheduler_pending_pods` lines with a `queue` label (`active`, `backoff`, `unschedulable`, `gated`). On an idle cluster every value is `0`.

:warning: **If you get `Unauthorized` or `Forbidden`**, the service account or its binding from lab 13 is missing. Go back and create it.

### 2. Fill the worker

Use a Deployment so you can free capacity with one `scale`:

```sh
kubectl -n sched-lab apply -f - <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: {name: ballast}
spec:
  replicas: 3
  selector: {matchLabels: {app: ballast}}
  template:
    metadata: {labels: {app: ballast}}
    spec:
      containers:
      - name: pause
        image: registry.k8s.io/pause:3.9
        resources: {requests: {cpu: 500m}}
EOF
```

Adjust `replicas` and `cpu` until the worker has nearly no allocatable CPU left.

:white_check_mark: **Expect:** all `ballast` pods `Running`, and under 600m of CPU requests left on the worker.

**Why:** you're filling [the accounting you read](15-the-line-that-writes-insufficient-cpu.md), not the node's actual load.

## Steps

### 1. Start a metrics watch

In one session:

```sh
while :; do date +%T; smetrics | grep -E '^scheduler_pending_pods'; sleep 1; done
```

:white_check_mark: **Expect:** a timestamp and the four gauges, once a second.

### 2. Submit the pod that cannot fit

```sh
kubectl -n sched-lab run waiter --image=registry.k8s.io/pause:3.9 --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"pause","image":"registry.k8s.io/pause:3.9","resources":{"requests":{"cpu":"600m"}}}]}}'
```

:white_check_mark: **Expect:** `waiter` stays `Pending`, and the gauge `queue="unschedulable"` goes to `1`, not `active` or `backoff`.

### 3. Leave it alone for six minutes

Don't touch anything. Watch the metric. This scores prediction three: is the pod retried on its own, and does the count move between queues while nothing in the cluster changes?

:white_check_mark: **Expect:** between 5 minutes and 5 minutes 30 seconds after the pod's last attempt, it is retried once and still doesn't fit. The gauge may not even flicker, because the retry takes milliseconds. Step 5's counter is the proof.

**Why:** that's the flush. It moves pods that have been unschedulable for more than 5 minutes, and it checks every 30 seconds. Six minutes is the shortest wait that is sure to catch it.

### 4. Free the capacity and time the move

```sh
date +%T.%N; kubectl -n sched-lab scale deployment ballast --replicas=1
kubectl -n sched-lab get pod waiter -o wide -w
```

:white_check_mark: **Expect:** `waiter` gets a node within a second or two of the `scale`. Write down both times. The ratio between this and step 3 is the finding.

**Why:** the move waits for a `ballast` pod object to be deleted, which takes the kubelet a moment, not for the `scale` command. The scheduler only releases a pod's resources when the pod is gone.

### 5. Get the scheduler's view of the same moment

```sh
kubectl -n sched-lab describe pod waiter | sed -n '/Events/,$p'
smetrics | grep -E 'scheduler_pod_scheduling_attempts|scheduler_queue_incoming_pods_total' | head -20
```

:white_check_mark: **Expect:**

- `scheduler_queue_incoming_pods_total` carries an `event` label naming *what kind of cluster change* moved the pod. The flush in step 3 shows as `event="UnschedulableTimeout"`. The fast move shows as `event="AssignedPodDelete"`, a pod deletion, not a node change. The node didn't change at all; other pods left it.
- The `FailedScheduling` event is **not** repeated once per retry. Events are aggregated, so a pod retried forty times may show a count rather than forty lines.

**Why:** if you conclude from the event list that the scheduler stopped trying, aggregation has fooled you. The metric is the truth here. Picking the right one of two sources is worth more than the measurement.

## Takeaway

> The flush moved the pod after five minutes; the deletion moved it in a second. The event path is the mechanism, and the flush is the net.

The difference between a pod deletion and a node change is the whole subject of [lab 23](23-the-hint-that-decides-a-retry.md).

## Write down

- [ ] Predictions one and three, scored against your measured numbers.
- [ ] The event label from the fast path.
- [ ] One sentence on why the flush exists, given how much slower it is.

## Clean up

Leave `ballast` at 1 replica and `waiter` running; [the next lab](21-the-backoff-you-can-time.md) refills from here. The topology stays.

??? info "Resource notes"
    Four small pause pods on `pair`. The six-minute wait in step 3 is real and unavoidable. It's the shortest way to observe a timer whose whole purpose is to be slower than everything else. 7.5GB total.
