<a id="bind-a-pod-with-one-post"></a>
# Scheduling, minus the scheduler: one POST to a subresource

!!! abstract "At a glance"
    **You will learn:** everything a scheduler does ends in a single write: a `Binding` POSTed to the pod's `binding` subresource. A pod nobody is scheduling starts running the moment you send one by hand, and the kubelet can't tell your request from `kube-scheduler`'s.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up from [lab 6](06-three-rejections-three-plugins.md), with the `sched-lab` namespace. `forge` is at 2560MB from [lab 7](07-fifteen-thirty-six-will-not-link-a-scheduler.md). Nothing else.

## Why this matters

This is the smallest possible thing before [the from-scratch scheduler](09-two-hundred-lines-that-schedule.md), so the program you write next is demystified before it exists. It also produces the 409 Conflict that [drill 5.C4](10-5c4-two-schedulers-one-pod.md) depends on.

## Setup

### 1. Create a pod no scheduler will touch

It names a scheduler that doesn't exist:

```sh
kubectl -n sched-lab apply -f - <<'EOF'
apiVersion: v1
kind: Pod
metadata: {name: manual}
spec:
  schedulerName: nobody-at-all
  containers: [{name: pause, image: registry.k8s.io/pause:3.9}]
EOF
kubectl -n sched-lab get pod manual -o wide
kubectl -n sched-lab describe pod manual | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** the pod is `Pending` with no node, and `Events` is empty.

## Steps

### 1. Confirm the negative result

:white_check_mark: **Expect:** `Pending`, `spec.nodeName` empty, and **no `FailedScheduling` event**.

**Why:** nothing refused this pod, because nothing looked at it. That's a different state from [the three refusals in lab 6](06-three-rejections-three-plugins.md), and telling them apart on sight is worth thirty seconds now.

### 2. Send the binding

```sh
NODE=<worker-node>
cat > /tmp/binding.json <<EOF
{"apiVersion":"v1","kind":"Binding",
 "metadata":{"name":"manual","namespace":"sched-lab"},
 "target":{"apiVersion":"v1","kind":"Node","name":"$NODE"}}
EOF
kubectl create --raw /api/v1/namespaces/sched-lab/pods/manual/binding -f /tmp/binding.json
```

:white_check_mark: **Expect:** the API server echoes back a `Status` with `"status":"Success"`.

### 3. Watch the pod start

Don't touch anything else:

```sh
kubectl -n sched-lab get pod manual -o wide -w
```

:white_check_mark: **Expect:** `spec.nodeName` set to the worker, then `ContainerCreating`, then `Running`, within a couple of seconds. Stop the watch with `Ctrl-C`.

**Why:** the POST carried no scheduling logic at all. The kubelet runs whatever pod names its node.

### 4. Send it again, to the other node

```sh
sed -i "s/$NODE/<cp-node>/" /tmp/binding.json
kubectl create --raw /api/v1/namespaces/sched-lab/pods/manual/binding -f /tmp/binding.json
```

:white_check_mark: **Expect:** **409 Conflict**: `Operation cannot be fulfilled on pods/binding "manual": pod manual is already assigned to node "<worker-node>"`.

**Why:** that refusal is the API server's, not the scheduler's. It's the whole mechanism that makes two schedulers merely wasteful rather than corrupting. [Lab 10](10-5c4-two-schedulers-one-pod.md) is where that matters.

### 5. Find the code behind the subresource

So the subresource is a code path, not just a URL:

```sh
cd ~/src/kubernetes
grep -rn 'Binding' pkg/registry/core/pod/storage/storage.go | head -20
```

Read `BindingREST.Create` and `setPodNodeAndMetadata`. Answer one question: what does the handler set on the pod, and what does it refuse to do if that field is already set?

:white_check_mark: **Expect:** a guarded update inside `GuaranteedUpdate`. It refuses if `spec.nodeName` is already set (or the pod is being deleted, or still has scheduling gates). Otherwise it sets `spec.nodeName` and the `PodScheduled=True` condition. The error is wrapped as a Conflict.

**Why:** this is the same optimistic-concurrency shape as [the conflict machinery from P3](../../phases/03-api-machinery.md#m3-5), not anything scheduler-specific.

## Takeaway

> A scheduler is a program that decides which node name to put in that JSON. Everything else in this phase is about making that decision well and fast.

## Write down

- [ ] The 409's full message.
- [ ] One sentence naming what a scheduler is, given this lab.

## Clean up

```sh
kubectl -n sched-lab delete pod manual
rm /tmp/binding.json
```

The topology stays.

??? info "Resource notes"
    One pause pod. No build. `pair` at 5.0GB plus `forge` at 2560MB, unchanged from [lab 7](07-fifteen-thirty-six-will-not-link-a-scheduler.md).
