<a id="two-hundred-lines-that-schedule"></a>
# Build artifact 1: a scheduler with no framework in it

!!! abstract "At a glance"
    **You will build:** `build/05-scheduler-clientgo/`, a scheduler in plain `client-go` that watches for pods naming it, picks a node that fits, and binds. This is [stage 1](../../strands/build-mechanics.md#two-stages): `go run` on [`forge`](../../strands/lab-topologies.md#build-guest) against the live cluster's API. [Stage 2](30-a-second-scheduler-by-schedulername.md) is a separate lab.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up with the `sched-lab` namespace, and [`forge` is at 2560MB](07-fifteen-thirty-six-will-not-link-a-scheduler.md). You need [the one POST from lab 8](08-bind-a-pod-with-one-post.md) for the output side, and [the call path from lab 1](01-the-sig-tour-in-call-order.md) for the shape you're deliberately *not* copying.

    **Keep it running:** the scheduler, and the `mine` Deployment at 4 replicas. The next two labs drive this artifact.

## Why this matters

This is the phase's centre. Everything in modules 5.3 and 5.4 answers one question: *what does the real scheduler do that this one doesn't?* You build the smallest thing that places pods, so every later mechanism has a gap in your code to point at.

## Build

```
build/05-scheduler-clientgo/
  cmd/toy-scheduler/main.go    flags, client, informers, signal handling, Run
  pkg/sched/
    scheduler.go               the loop: next pod, choose, bind, report
    fit.go                     the fit predicate, and nothing more
    bind.go                    the Binding POST and the event
```

What it must satisfy, as an interface rather than an implementation:

1. **A pod informer with a two-condition filter.** `spec.schedulerName` equals this scheduler's name (a flag, defaulting to `toy-scheduler`), and `spec.nodeName` is empty. A pod that fails either isn't this program's business. Get the second condition wrong and you try to bind pods that are already running; the 409 from [lab 8](08-bind-a-pod-with-one-post.md) is what you'll see.
2. **A node informer and a lister,** not a `List` call per pod. The scheduler asks about every node for every pod. Doing that against the API server would make its rate a function of node count times pod count.
3. **A fit predicate that counts only CPU and memory requests** against the node's allocatable, minus the requests of pods already assigned to that node. Nothing else: no taints, no affinity, no ports. The gaps are the point; you'll name them in the write-up.
4. **A choice among the nodes that fit,** by a rule you can state in one sentence and defend. First-fit is acceptable. Whatever you pick, *state* it, because [module 5.6](34-placement-that-differs-measurably.md) compares it against a real scoring plugin.
5. **The bind, and an event.** POST the `Binding`. Emit a `Scheduled` event on success and a `FailedScheduling` event with a reason on failure, so the pod is diagnosable with `kubectl describe` just as in [lab 6](06-three-rejections-three-plugins.md).
6. **No retry cleverness, deliberately.** If no node fits, log it, emit the event, and drop the pod. Don't queue it, don't back off, don't re-enqueue on node changes. That absence is what [module 5.4](18-find-the-queue-yourself.md) is for, and building the queue now would rob it of its subject.
7. **A `--dry-run` flag** that does everything except the POST. You'll want it in [lab 10](10-5c4-two-schedulers-one-pod.md).

## Gate

[A falsifiable written claim](../../strands/build-mechanics.md#gates). That's this artifact's tier, and the honest one: there's no upstream harness for a scheduler you invented. Write the claim so a hostile reader could check it and find it wrong. It must be about *this code against that cluster*, with a `file:line` in your source and a command that produces the counter-evidence if you're wrong.

The strongest form is a statement about what your scheduler does that the default one doesn't, or doesn't do that the default one does. You'll have several candidates by the end of step 4.

## Steps

### 1. Start the scheduler

```sh
cd ~/src/k8s-academy/build/05-scheduler-clientgo
go build ./... && go run ./cmd/toy-scheduler --kubeconfig=$HOME/.kube/config -v=2
```

:white_check_mark: **Expect:** a clean build, then the scheduler logs that its informers synced and waits. Leave it running and use a second session for the rest.

### 2. Give it four pods

```sh
kubectl -n sched-lab apply -f - <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: {name: mine}
spec:
  replicas: 4
  selector: {matchLabels: {app: mine}}
  template:
    metadata: {labels: {app: mine}}
    spec:
      schedulerName: toy-scheduler
      containers:
      - name: pause
        image: registry.k8s.io/pause:3.9
        resources: {requests: {cpu: 200m, memory: 64Mi}}
EOF
kubectl -n sched-lab get pods -o wide -w
```

:white_check_mark: **Expect:** four pods placed within a second or so, spread by whatever rule you chose. Stop the watch with `Ctrl-C`.

**Why:** the placement may look wrong next to the default scheduler's, in a way you can defend. First-fit piles everything onto one node until it's full. That's a legitimate scheduler; it's just a bad one.

### 3. Ask for more than fits

```sh
kubectl -n sched-lab scale deployment mine --replicas=40
kubectl -n sched-lab describe pod <one that stayed Pending> | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** the pods that don't fit get a `FailedScheduling` event from your scheduler **once**, then nothing more.

### 4. Free the cluster and watch nothing happen

Delete the running pods so the whole cluster has room:

```sh
kubectl -n sched-lab delete pod -l app=mine --field-selector=status.phase=Running
kubectl -n sched-lab get pods -o wide
```

:white_check_mark: **Expect:** the ReplicaSet's *new* replacement pods get placed, but the pods that were already `Pending` stay `Pending` forever.

**Why:** that permanence is the finding. It's the difference between a scheduler and a scheduling *loop*: nothing in your program watches the world for reasons to reconsider.

### 5. Find a pod the default scheduler would have refused

```sh
kubectl -n sched-lab get pods -o wide | grep <cp-node>
```

:white_check_mark: **Expect:** at least one pod running on the control-plane node, despite its `NoSchedule` taint.

**Why:** you didn't implement taints, and the kubelet runs whatever is bound to it. It's the most concrete possible statement of what the default plugin set is worth.

## Takeaway

> Placing a pod is easy. Everything the real scheduler adds is about placing it correctly, and reconsidering when the world changes.

## Write down

- [ ] The gate claim, with its `file:line` citation.
- [ ] The one-sentence statement of your choice rule.
- [ ] The things the default set checks that your `fit.go` doesn't, taken from [your lab 4 mapping](04-what-actually-runs-by-default.md), not from memory. That list is the spine of [the capstone](37-the-capstone-narrative.md).

## Clean up

Delete the excess pods but keep the rest:

```sh
kubectl -n sched-lab scale deployment mine --replicas=4
```

Leave the scheduler running and the Deployment in place at 4 replicas. The next two labs drive this artifact. The topology stays.

??? info "Resource notes"
    One Go process on `forge`, in the shape [the strand measured at 564 MiB linking](../../strands/build-mechanics.md#measurements). This artifact is `client-go` only and never links k/k, so it would in fact fit at 1536MB. The guest is at 2560MB anyway because [lab 28](28-the-out-of-tree-plugin.md) really needs it, and resizing twice costs a reboot each time. `pair` gains a handful of pause pods. 7.5GB total, 2.0GB of margin.
