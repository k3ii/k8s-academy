<a id="the-backoff-you-can-time"></a>
# Attempt 1, 3 and 6: the gaps double until they stop

!!! abstract "At a glance"
    **You will learn:** a pod that keeps failing to schedule is retried on a doubling delay, from an initial value to a cap. You read both from the source before measuring. The delay is per pod and lives with the pod's queue entry. You observe it as the gap between attempts in the scheduler's own log.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the state machine](19-three-queues-and-two-exits.md) (this lab scores its second prediction) and [lab 20's `ballast` and `waiter`](20-watch-a-pod-move.md).

## Why this matters

[Lab 20](20-watch-a-pod-move.md) showed a long-failing pod still scheduling within a second of a change. This lab gives the reason: the backoff caps at seconds, so it stops a hot loop without ever giving up on the pod.

## Setup

### 1. Raise the scheduler's verbosity and turn off the early pop

```sh
ssh zain@10.10.10.130 "sudo sed -i 's|- --leader-elect=true|- --leader-elect=true\n    - --v=4\n    - --feature-gates=SchedulerPopFromBackoffQ=false|' /etc/kubernetes/manifests/kube-scheduler.yaml"
kubectl -n kube-system get pods -l component=kube-scheduler -w
```

:white_check_mark: **Expect:** the scheduler pod restarts and is `Running` again within a minute.

**Why:** `--v=4`, not `10`. The attempt lines are logged at level 3, and level 10 would bury them. The feature gate matters as much. Since 1.33, `SchedulerPopFromBackoffQ` (KEP-5142) lets the scheduler take a pod out of `backoffQ` before its backoff ends whenever `activeQ` is empty. Here `waiter` is the only pending pod, so `activeQ` is nearly always empty and you would never see the doubling.

### 2. Start capturing the log

Only after the new scheduler pod is `Running`:

```sh
kubectl -n kube-system logs -f -l component=kube-scheduler --tail=0 > /tmp/backoff.log &
```

:white_check_mark: **Expect:** the job runs in the background and `/tmp/backoff.log` exists.

:warning: **If you started it before the restart**, it is following the old pod and records nothing. Kill it and start it again.

### 3. Make `waiter` unschedulable again

`waiter` has been `Running` since lab 20. A bound pod never re-enters the queue, so refill the worker, then delete and recreate `waiter`:

```sh
kubectl -n sched-lab scale deployment ballast --replicas=3
kubectl -n sched-lab delete pod waiter
kubectl -n sched-lab run waiter --image=registry.k8s.io/pause:3.9 --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"pause","image":"registry.k8s.io/pause:3.9","resources":{"requests":{"cpu":"600m"}}}]}}'
```

:white_check_mark: **Expect:** three `ballast` pods `Running`, and `waiter` `Pending`.

## Steps

### 1. Burn attempts on purpose

Each scheduled pod that is deleted is an event that makes the scheduler reconsider `waiter`, and each reconsideration fails. Keep the events dense, about one a second, so the backoff and not the loop sets the gaps:

```sh
for i in $(seq 1 40); do
  kubectl -n sched-lab run churn-$i --image=registry.k8s.io/pause:3.9 --restart=Never
  sleep 1
  kubectl -n sched-lab delete pod churn-$i --wait=false
done
```

:white_check_mark: **Expect:** about a minute of churn pods created and deleted. They request no CPU, so they schedule onto the full worker; that's fine.

**Why:** what generates a retry is the *deletion* of a scheduled pod. Every iteration produces one.

### 2. Extract the attempt times

```sh
grep 'Attempting to schedule pod' /tmp/backoff.log | grep waiter \
  | awk '{print $2}' | cat -n
```

Compute the gaps by hand. Six numbers is not a script's job.

:white_check_mark: **Expect:** gaps of about 1, 2, 4, 8, 10, 10 seconds. Each is rounded up to the next event and to the queue's one-second flush window, so expect them to run a little long.

### 3. Compare against the constants

Check the shape, not the exact values. Does gap N roughly double gap N−1, and where does it stop growing?

:white_check_mark: **Expect:** doubling from the 1-second initial value to the 10-second cap you found in [lab 19](19-three-queues-and-two-exits.md), reached by about the fifth gap.

**Why:** the cap is reached in a handful of attempts, and that's the design point. The backoff stops a hot loop; it doesn't give up. A pod that has been failing for an hour is still retried on that cap and schedules promptly when the cluster changes.

### 4. Confirm the reset

Free the capacity and let `waiter` schedule:

```sh
kubectl -n sched-lab scale deployment ballast --replicas=1
kubectl -n sched-lab get pod waiter -o wide
```

:white_check_mark: **Expect:** `waiter` bound to the worker. Its retry count is gone with its queue entry. A bound pod never goes back into the queue, so the next unschedulable pod you create starts again at the 1-second gap.

### 5. Find the per-pod bookkeeping in the source

"Per pod" is the claim most easily got wrong:

```sh
grep -n 'UnschedulableCount\|ConsecutiveErrorsCount\|calculateBackoffDuration' pkg/scheduler/backend/queue/backoff_queue.go
```

Answer: where is the count stored, and what resets it?

:white_check_mark: **Expect:** `getBackoffTime` reads `UnschedulableCount` (or `ConsecutiveErrorsCount`, after errors) from the pod's `QueuedPodInfo`, and `calculateBackoffDuration` shifts the initial value left by that count, up to the cap. The counter is in the scheduler's memory, attached to the queue entry, and disappears with it.

**Why:** a scheduler restart rebuilds the queue from scratch, so it resets every pod's backoff. **Restarting the scheduler makes a stuck cluster retry everything at once.** That's a real operational lever, and a real way to cause a thundering herd.

### 6. Compare with the workqueue

Answer in one paragraph. [P4's workqueue](../../phases/04-controllers.md#m4-2) had the same doubling shape, with different constants and a different failure model. Say what the scheduler's version protects that the workqueue's does not. Say why the scheduler needs *both* a backoff and a separate unschedulable set, when a workqueue makes do with one structure.

:white_check_mark: **Expect:** a paragraph that separates "retry soon, but not in a hot loop" (backoff) from "don't retry until something relevant changes" (the unschedulable set).

## Takeaway

> The backoff is per pod, in memory, and capped at seconds. It stops a hot loop without giving up on the pod.

## Write down

- [ ] The gap table, and prediction two scored.
- [ ] The answer to step 5, with `file:line`.
- [ ] The comparison paragraph from step 6.

## Clean up

```sh
kubectl -n sched-lab delete pod --all --ignore-not-found
ssh zain@10.10.10.130 'sudo cp /root/kube-scheduler.yaml.bak /etc/kubernetes/manifests/kube-scheduler.yaml'
```

Restoring the backup removes the `--v=4` and feature-gate flags. It also removes [the `--config` plumbing](16-the-knob-that-cannot-move-here.md) if the backup predates it. Check, and re-apply the config file if so, because [exercise 31](31-a-profile-not-a-binary.md) builds on it. Keep the `ballast` Deployment at 1 replica; [the drill](22-5c1-an-unschedulable-backlog.md) scales it. **The topology stays.**

??? info "Resource notes"
    Forty short-lived pause pods, created and deleted one at a time. Set the verbosity back in the clean-up; `--v=4` is far cheaper than `10`, but this lab runs for several minutes. 7.5GB total.
