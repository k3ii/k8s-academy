<a id="the-hint-that-decides-a-retry"></a>
# Ten cluster changes, one retry: the plugin decides which events are its business

!!! abstract "At a glance"
    **You will learn:** not every cluster change wakes a pending pod. Each plugin declares which events could change its own verdict, and a hint function decides, per event, whether *this* pod is worth retrying. You produce ten irrelevant events and see zero extra attempts, then one relevant event and see exactly one.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the backoff measurement](21-the-backoff-you-can-time.md), which counted attempts, and [the queue state machine](19-three-queues-and-two-exits.md), which is where the moved pods go.

## Why this matters

This is the mechanism that makes the event-driven exit selective rather than a broadcast. Without it, every node update would send every stuck pod back for a retry.

## Setup

### 1. Define the metrics helper

The scheduler's metrics are not in `kubectl get --raw /metrics`. Use the helper from [lab 13](13-why-the-bind-is-async.md):

```sh
smetrics() { ssh zain@10.10.10.130 "curl -sk -H 'Authorization: Bearer $(kubectl -n kube-system create token metrics-reader)' https://127.0.0.1:10259/metrics"; }
```

:white_check_mark: **Expect:** `smetrics | grep -c '^scheduler_'` prints a number above zero.

### 2. Raise the scheduler's verbosity again

[Lab 21's clean-up](21-the-backoff-you-can-time.md) restored the manifest. Set `--v=4` again, without the feature gate this time:

```sh
ssh zain@10.10.10.130 "sudo sed -i 's|- --leader-elect=true|- --leader-elect=true\n    - --v=4|' /etc/kubernetes/manifests/kube-scheduler.yaml"
kubectl -n kube-system get pods -l component=kube-scheduler -w
```

:white_check_mark: **Expect:** the scheduler pod restarts and is `Running` within a minute.

### 3. Start the log, then create one pod pending for a resource reason

Start the log only after the new scheduler pod is `Running`:

```sh
kubectl -n kube-system logs -f -l component=kube-scheduler --tail=0 > /tmp/hints.log &
kubectl -n sched-lab scale deployment ballast --replicas=3
kubectl -n sched-lab run waiter --image=registry.k8s.io/pause:3.9 --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"pause","image":"registry.k8s.io/pause:3.9","resources":{"requests":{"cpu":"600m"}}}]}}'
```

:white_check_mark: **Expect:** `waiter` `Pending` with `Insufficient cpu`.

### 4. Capture the counters before

```sh
smetrics | grep -E '^scheduler_queue_incoming_pods_total|^scheduler_event_handling_duration_seconds_count' > /tmp/incoming-before.txt
```

:white_check_mark: **Expect:** a file with one line per queue and event label seen so far.

## Steps

### 1. Read the declaration before producing the events

Every plugin that can be affected by cluster state declares which events it cares about:

```sh
grep -rn 'EventsToRegister' pkg/scheduler/framework/plugins/noderesources/fit.go \
     pkg/scheduler/framework/plugins/tainttoleration/*.go
```

Write down what `noderesources` declares. Then find its hint functions, the ones handed the old and new objects that return a decision:

```sh
grep -n 'func (f \*Fit) isSchedulableAfter\|QueueSkip\|fwk.Queue' pkg/scheduler/framework/plugins/noderesources/fit.go
```

Predict, from that code alone, what happens to `waiter` when a node's **labels** change and its allocatable doesn't.

:white_check_mark: **Expect:** `Fit` registers pod deletions and node `Add|UpdateNodeAllocatable`, not label updates. Its node hint returns `QueueSkip` when allocatable hasn't changed. Its pod hint returns `Queue` when a scheduled pod is deleted.

### 2. Read the registration side

`eventhandlers.go` is where informers are wired to the queue:

```sh
grep -n 'AddEventHandler\|addAllEventHandlers\|func (sched \*Scheduler) add' pkg/scheduler/eventhandlers.go | head -20
```

List the resources the scheduler watches.

:white_check_mark: **Expect:** a longer list than "pods and nodes", including CSI nodes, CSI drivers and storage capacity. For each one with no obvious link to placement, name the plugin that must have asked for it. If you can't, you've found a plugin you haven't read.

### 3. Produce ten irrelevant events

```sh
for i in $(seq 1 10); do kubectl label node <worker-node> academy.k3ii.dev/churn=$i --overwrite; sleep 1; done
grep -c 'Attempting to schedule pod.*waiter' /tmp/hints.log
```

:white_check_mark: **Expect:** a count of `1`, the attempt at creation. The label churn added none.

### 4. Produce one relevant event

```sh
kubectl -n sched-lab scale deployment ballast --replicas=2
grep -c 'Attempting to schedule pod.*waiter' /tmp/hints.log
```

:white_check_mark: **Expect:** a count of `2`, once the `ballast` pod is gone. `waiter` may fit now or may not; either way it was retried exactly once.

### 5. Attribute the moves

```sh
smetrics | grep -E '^scheduler_queue_incoming_pods_total|^scheduler_event_handling_duration_seconds_count' > /tmp/incoming-after.txt
diff /tmp/incoming-before.txt /tmp/incoming-after.txt
```

:white_check_mark: **Expect:**

- `scheduler_event_handling_duration_seconds_count{event="NodeUpdateNodeLabel"}` up by at least 10. The scheduler received and handled every label change.
- `scheduler_queue_incoming_pods_total` with `event="AssignedPodDelete"` up by one. Nothing for the label changes.

**Why:** the label events were delivered, and none of them moved your pod. That's different from the event not happening, and the two counters are how you tell them apart. In 1.35 queueing hints are GA and always on, so the skip happens even before a hint runs: no plugin that rejected `waiter` (`NodeResourcesFit`) registered for label changes. `NodeAffinity` did register, which is why the event reaches the queue at all.

### 6. Say what hints are for

Read [KEP-4247](../../strands/source-reading.md#area-3-scheduler) for the problem statement. Answer the module's question: what did the scheduler do before hints existed, and what does that cost on a cluster with a large unschedulable backlog and a busy node population?

:white_check_mark: **Expect:** an amplification argument. Without hints, every node update moves the whole unschedulable set back for a retry. A cluster with a thousand stuck pods and a node that updates every ten seconds spends its scheduler doing nothing else.

**Why:** that's the failure mode the KEP names. It's the same shape as the hot loop [P4 measured on a workqueue](../../phases/04-controllers.md#m4-2): a retry policy that is correct and unaffordable.

## Takeaway

> An event reaching the scheduler is not a retry. The plugins that rejected the pod decide which events are their business.

## Write down

- [ ] The two attempt counts, and the counter diff.
- [ ] The `EventsToRegister` declaration and the hint verdict, with `file:line`.
- [ ] The full watched-resource list.
- [ ] The amplification paragraph.

## Clean up

```sh
kubectl label node <worker-node> academy.k3ii.dev/churn-
kubectl -n sched-lab delete pod waiter --ignore-not-found
rm /tmp/incoming-*.txt
```

**The topology stays.**

??? info "Resource notes"
    Label writes and one scale. No new pods beyond `waiter`. 7.5GB total.
