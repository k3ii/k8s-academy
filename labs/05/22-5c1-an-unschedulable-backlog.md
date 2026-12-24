<a id="5c1-an-unschedulable-backlog"></a>
# 5.C1 — fifty pods that will not schedule, diagnosed from the outside

!!! abstract "At a glance"
    **You will learn:** a backlog of unschedulable pods can be diagnosed without scheduler source or logs. The pod events name the plugin, and the metrics name the queue and the count. Together they tell *"the cluster is full"* apart from *"these pods ask for something no node has"*: the same symptom, different incidents. When capacity returns, the backlog drains in one stampede whose shape you can predict.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the queue metrics](20-watch-a-pod-move.md) and [the rejection strings](06-three-rejections-three-plugins.md).

## Why this matters

This is [drill 5.C1](../../phases/05-scheduler.md#chaos). It pulls on the event message you first produced in [lab 6](06-three-rejections-three-plugins.md).

## Setup

### 1. Define the metrics helper

The scheduler's metrics are not in `kubectl get --raw /metrics`. Use the helper from [lab 13](13-why-the-bind-is-async.md):

```sh
smetrics() { ssh zain@10.10.10.130 "curl -sk -H 'Authorization: Bearer $(kubectl -n kube-system create token metrics-reader)' https://127.0.0.1:10259/metrics"; }
```

:white_check_mark: **Expect:** `smetrics | grep -c '^scheduler_'` prints a number above zero.

### 2. Create the backlog at zero

The pods must request CPU, or cause A below never makes them pending:

```sh
kubectl -n sched-lab create deployment backlog --image=registry.k8s.io/pause:3.9 --replicas=0
kubectl -n sched-lab set resources deployment backlog --requests=cpu=100m
```

:white_check_mark: **Expect:** a `backlog` Deployment with 0 replicas and a 100m CPU request.

### 3. Have a cause drawn

Have someone else, or a coin, choose **one** of three causes without telling you which, and apply it. If you're working alone, write the three on slips, draw one, apply it, and leave it for a day:

- **A.** Scale `ballast` until the worker's allocatable CPU is exhausted.
- **B.** Give the `backlog` pods a `nodeSelector` for a label no node carries.
- **C.** Taint both nodes with a taint the `backlog` pods don't tolerate.

:white_check_mark: **Expect:** one cause applied, and you don't know which.

### 4. Submit the backlog

```sh
kubectl -n sched-lab scale deployment backlog --replicas=50
```

:white_check_mark: **Expect:** most or all of the fifty `backlog` pods `Pending`.

## Steps

Diagnose against a clock, and write the time at each step.

### 1. Establish the scale before the cause

Metrics only:

```sh
smetrics | grep -E '^scheduler_pending_pods|^scheduler_unschedulable_pods'
```

:white_check_mark: **Expect:** `scheduler_pending_pods{queue="unschedulable"}` near 50, and `scheduler_unschedulable_pods` counting pods against the plugin that rejected them.

### 2. Name the cause from a single pod

```sh
kubectl -n sched-lab get pods --field-selector spec.nodeName= -o name | head -1
kubectl -n sched-lab describe pod <that one> | sed -n '/Events/,$p'
```

Stop and commit to A, B or C in writing before step 3.

:white_check_mark: **Expect:** a `FailedScheduling` event of the form `0/2 nodes are available: …`, ending with a `preemption: 0/2 nodes are available: …` tail. The count clauses, how many nodes each reason accounted for, separate the causes. A and C produce visibly different sentences, and the counts give away which is which before you check the node.

### 3. Confirm without guessing

Use the check that matches your answer, and only that one:

```sh
kubectl describe node <worker-node> | sed -n '/Allocated resources/,/^Events/p'   # for A
kubectl get nodes --show-labels                                                    # for B
kubectl get nodes -o custom-columns=NAME:.metadata.name,TAINTS:.spec.taints        # for C
```

:white_check_mark: **Expect:** the check confirms your committed answer, in under two minutes from the start. The event message is unusually good: it names the plugin and counts nodes.

### 4. Make the smallest change, and time the drain

State the smallest change that clears the backlog, then make it:

```sh
date +%T.%N
# the single change
kubectl -n sched-lab get pods --field-selector spec.nodeName= -w
```

:white_check_mark: **Expect:** pods leave the pending list fast but **not instantly**.

### 5. Watch the drain as a rate

```sh
while :; do date +%T; kubectl -n sched-lab get pods --field-selector spec.nodeName= --no-headers | wc -l; sleep 1; done
```

:white_check_mark: **Expect:** the count falls over a small number of seconds. The order is one you can't control and shouldn't care about. If fewer pods fit than were submitted, the tail stays pending with the same message.

**Why:** the rate is limited by the same serial scheduling cycle [you measured](13-why-the-bind-is-async.md), not by the queue. Fifty pods schedule one after another, at whatever the cycle costs. They can only land on the worker, because the control plane carries its own taint. The backlog shrinking is not the backlog gone. Reporting "resolved" on a partial drain is the mistake this drill guards against.

## Takeaway

> The event names the plugin and counts the nodes. The metrics give the size. Neither needs the source.

## Write down

- [ ] The drawn cause, your committed answer, and the time to diagnosis.
- [ ] The smallest change, and the drain rate in pods per second.
- [ ] One sentence naming what would have made this diagnosis *hard*: a cause whose message you don't recognise. [Lab 23](23-the-hint-that-decides-a-retry.md) and [lab 24](24-a-pod-that-is-never-considered.md) both supply one.

## Clean up

```sh
kubectl -n sched-lab delete deployment backlog
kubectl uncordon <cp-node> <worker-node> 2>/dev/null
kubectl taint nodes --all <the drill taint>- 2>/dev/null
kubectl get nodes -o custom-columns=NAME:.metadata.name,TAINTS:.spec.taints,UNSCHED:.spec.unschedulable
```

That last line is the check that matters. Cause C taints both nodes. A drill taint left on either one makes every later lab in this phase fail for a reason you've stopped suspecting. Only the control plane's own `node-role.kubernetes.io/control-plane` taint should remain. **The topology stays.**

??? info "Resource notes"
    Fifty pause pods requested at once on a two-node cluster. Most stay `Pending`, which costs the API server and etcd a little and the nodes nothing: a pending pod is an object, not a process. If cause A is drawn, `ballast` fills the node, and that's the only variant that puts real containers on it. 7.5GB total.
