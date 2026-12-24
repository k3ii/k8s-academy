<a id="a-hard-error-at-reserve"></a>
# Failing after the decision costs more than failing before it

!!! abstract "At a glance"
    **You will learn:** a plugin that returns an error at `Reserve` fails the pod *after* filtering has succeeded and the pod is already assumed in the cache. Every reserve plugin must un-reserve, the cache must forget the pod, and the pod goes back to the queue with an attempt spent. A `Filter` rejection at the same rate costs a fraction of that. The asymmetry is declared in `interface.go`, and you can measure it in the scheduler's metrics.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with [your plugin](28-the-out-of-tree-plugin.md) running as stage 1 on `forge`. It's the only way to fail on demand at a chosen extension point. You need [the extension-point table](02-eleven-points-and-what-an-error-does.md), where you wrote down what an error at each point does. This lab tests that column.

## Why this matters

[The extension-point table](02-eleven-points-and-what-an-error-does.md) says the cost of failing rises the further down the cycle you go. Here you check it against counters instead of taking it on trust. It's also one of the checklist's three falsifiable claims, so you'll want the evidence in your own words. And it teaches an operational fact: the later a failure, the worse its diagnostics.

## Setup

### 1. Add `Reserve` to the plugin

Add one argument, `failReserveOnNode` (a node name, default empty), and reuse `rejectEverything` from [the build spec](28-the-out-of-tree-plugin.md). Implement `ReservePlugin`, both `Reserve` and `Unreserve`, and log a line in each with the pod and node. When the node matches `failReserveOnNode`, `Reserve` returns an error status.

Implementing a method isn't enough: the profile must enable the plugin at each extension point. Add `filter` and `reserve` entries to `/tmp/profile.yaml`:

```yaml
  plugins:
    filter:
      enabled: [{name: Concentrate}]
    score:
      enabled: [{name: Concentrate, weight: 10}]
    reserve:
      enabled: [{name: Concentrate}]
```

:white_check_mark: **Expect:** the plugin rebuilds with a warm link, and the scheduler starts with the new profile.

### 2. Get a way to read your scheduler's metrics

`kubectl get --raw /metrics` returns the **API server's** metrics, which have no `scheduler_` series. [Lab 13](13-why-the-bind-is-async.md) defined `smetrics` for the cluster's own `kube-scheduler`, with the `kube-system/metrics-reader` ServiceAccount bound to `system:monitoring`. The pods in this lab go to **your** stage-1 scheduler instead, which serves its own metrics on `https://127.0.0.1:10259/metrics` on `forge`. So reuse the token, and point the helper at `forge`:

```sh
smetrics() { curl -sk -H "Authorization: Bearer $(kubectl -n kube-system create token metrics-reader)" https://127.0.0.1:10259/metrics; }
```

Your scheduler checks that token against the API server (delegated authentication and authorization). Off-cluster, it can only do that if you tell it which kubeconfig to use, so restart it with:

```sh
/tmp/scheduler --config=/tmp/profile.yaml -v=4 \
  --authentication-kubeconfig=$HOME/.kube/config --authorization-kubeconfig=$HOME/.kube/config
smetrics | grep -c '^scheduler_'
```

:white_check_mark: **Expect:** a count in the hundreds.

:warning: **If you get a `401` or `403` body instead**, check the two kubeconfig flags, then that the ServiceAccount and its binding from lab 13 still exist.

## Steps

### 1. Predict from `interface.go` before running anything

For a pod that fails at `Reserve` on the only node that fits, write down:

- how many nodes were filtered, and how many were scored;
- which plugins' `Unreserve` runs;
- whether the pod is bound, and which queue it lands in;
- what the event says.

:white_check_mark: **Expect:** a written prediction for each item. You score it in step 5.

### 2. Record a baseline

Record the metrics that count work, then schedule ten pods normally:

```sh
smetrics | grep -E 'scheduler_framework_extension_point_duration_seconds_count|scheduler_schedule_attempts_total' > /tmp/rsv-before.txt
```

:white_check_mark: **Expect:** one `_count` line per extension point, status and profile, and `scheduler_schedule_attempts_total` by result and profile.

### 3. Fail at `Filter`

Restart the scheduler (same flags as step 2 of Setup) with `rejectEverything: true`. Submit ten pods to your profile, labelled `app=rsv`, and record the same metrics after 30 seconds.

:white_check_mark: **Expect:**

- The `PreFilter` and `PostFilter` counts rise; `Score` and `Reserve` don't move.
- The event names your plugin and counts nodes: `0/2 nodes are available: …`.

**Why:** there is no `Filter` row in this histogram. Filters are timed per plugin, not per extension point. `PostFilter` runs because every filter failure is followed by a preemption attempt.

### 4. Fail at `Reserve`

Restart with `rejectEverything: false` and `failReserveOnNode` set to the only node with capacity. Submit ten pods to your profile. Record again and compare:

```sh
smetrics | grep -E 'scheduler_framework_extension_point_duration_seconds_count|scheduler_schedule_attempts_total' > /tmp/rsv-after.txt
diff /tmp/rsv-before.txt /tmp/rsv-after.txt
```

:white_check_mark: **Expect:**

- `PreFilter`, `Reserve` and `Unreserve` rise for every attempt. `scheduler_schedule_attempts_total{result="error"}` rises too.
- `PreScore` and `Score` don't move: with one feasible node, `schedulePod` skips scoring.
- The counts keep climbing after the pods are submitted.

**Why:** an error isn't a rejection. The pod goes back through backoff and is retried on the ordinary backoff schedule, while the `Filter`-rejected pods wait in `unschedulablePods` for an event. Ten pods failing at `Reserve` do measurably more scheduler work than ten failing at `Filter`.

### 5. Read your own log for `Unreserve`

Confirm which plugins ran `Unreserve`, not just yours. Cross-check against [the default set](04-what-actually-runs-by-default.md): which default plugins register at `Reserve`, and did their `Unreserve` run?

:white_check_mark: **Expect:** `Unreserve` runs on **every** reserve plugin in the profile, including `VolumeBinding` (and `DynamicResources`), which did nothing wrong.

**Why:** that's the interesting half of step 6. An extension point after which failure needs cooperation from components that did nothing wrong is structurally more expensive than one where failure is a return value.

### 6. Answer from `interface.go`, not from the metrics

**Why is a `Reserve` failure costlier than a `Filter` rejection?** Give at least three costs. One isn't about CPU at all: it's about what the scheduler's cache believed while the pod was assumed.

:white_check_mark: **Expect:** three costs, each with its `interface.go` line (in `staging/src/k8s.io/kube-scheduler/framework/`).

### 7. Compare the two events

```sh
kubectl -n sched-lab describe pod -l app=rsv | sed -n '/Events/,$p' | tail -4
kubectl -n sched-lab get pod -l app=rsv -o jsonpath='{.items[0].status.conditions[?(@.type=="PodScheduled")].reason}{"\n"}'
```

:white_check_mark: **Expect:** the `FailedScheduling` message is `running Reserve plugin "Concentrate": …` with no node counts, and the `PodScheduled` reason is `SchedulerError`, not `Unschedulable`.

**Why:** a refusal names a plugin and counts nodes. An error at `Reserve` is just an error. **The further down the cycle a failure happens, the worse the diagnostics get.** That operational fact is worth more than the metric.

## Takeaway

> A `Filter` failure is a return value. A `Reserve` failure needs every reserve plugin and the cache to undo work, and then it happens again.

## Write down

- [ ] Your step 1 prediction, scored against the run.
- [ ] The two metric distributions.
- [ ] The list of `Unreserve` implementations that ran.
- [ ] The three costs from step 6, with the `interface.go` line for each.

## Clean up

```sh
kubectl -n sched-lab delete pods -l app=rsv --ignore-not-found
rm /tmp/rsv-*.txt
```

Set both arguments back off. **Rebuild and re-push the image with the new arguments included.** [Module 5.6](34-placement-that-differs-measurably.md) runs the image, not your working tree, and an argument that exists only on `forge` is one you can't use there. **The topology stays.**

??? info "Resource notes"
    Twenty short-lived pause pods across two runs, all of which fail. Nothing new compiles beyond a warm link on the guest you already sized. 7.5GB total.
