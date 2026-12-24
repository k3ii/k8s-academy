<a id="a-second-scheduler-by-schedulername"></a>
# Stage 2, shape one: your scheduler as a Deployment nobody privileged

!!! abstract "At a glance"
    **You will build:** [build artifact 1](09-two-hundred-lines-that-schedule.md) moved inside the cluster. That's an image in [the `forge` registry](../../strands/build-mechanics.md#registry), a ServiceAccount, the **smallest ClusterRole that lets it work**, and a Deployment in `academy-build` serving pods that name it in `spec.schedulerName`. This is [stage 2](../../strands/build-mechanics.md#two-stages) for the from-scratch scheduler, and the first of the phase's two deployment shapes.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the from-scratch scheduler](09-two-hundred-lines-that-schedule.md) running correctly outside the cluster. Nothing about the code changes here; everything about its identity does.

    **Keep it running:** the `toy-scheduler` Deployment. [The lease lab](32-the-lease-changes-hands.md) scales it to two.

## Why this matters

A scheduler is just a client with permission to create bindings. Moving it in-cluster forces you to write down exactly which permissions that is, and to prove the list is minimal by breaking it. It also exposes a circularity: something has to schedule the scheduler. That answers why the real `kube-scheduler` is a static pod. [Lab 31](31-a-profile-not-a-binary.md) deploys the second shape, and the contrast between them is the point.

## Steps

### 1. Derive the permissions before writing them

Go through your own source and list every API call it makes, with verb and resource. For each, say why it's needed. The list is the ClusterRole, and anything you can't justify is a permission to delete.

:white_check_mark: **Expect:** fewer than ten calls, each with a reason.

### 2. Write the ClusterRole from that list, and only from it

The rule people get wrong is the binding. It's a **subresource** of pods, `pods/binding`, and the verb is `create`, not `update`. That follows directly from [the POST you sent by hand](08-bind-a-pod-with-one-post.md).

:white_check_mark: **Expect:** a ClusterRole with a handful of rules, of which exactly one names a subresource.

### 3. Build and push

Follow [the image conventions](../../strands/build-mechanics.md#base-image) and [the identity conventions](../../strands/build-mechanics.md#identity):

```sh
cd ~/src/k8s-academy/build/05-scheduler-clientgo
docker buildx build --platform linux/amd64 -t forge.lab:5000/academy/toy-scheduler:v1 --push .
```

:white_check_mark: **Expect:** the push succeeds, and `curl -s http://forge.lab:5000/v2/academy/toy-scheduler/tags/list` lists `v1`.

### 4. Deploy it with no kubeconfig

It must use its ServiceAccount token through the in-cluster configuration:

```sh
kubectl -n academy-build apply -f deploy/
kubectl -n academy-build get deploy,pod
kubectl -n academy-build logs -l app=toy-scheduler --tail=20
```

The kubeconfig flag your `main.go` takes must be *absent* here.

:white_check_mark: **Expect:** one `toy-scheduler` pod `Running`, and logs showing its informers synced.

:warning: **If it works with the flag and fails without it**, the in-cluster configuration path isn't wired, and the rest of this lab measures the wrong thing.

### 5. Prove least privilege by breaking it

Remove one rule, apply, restart, and watch it fail. Then put it back:

```sh
kubectl auth can-i --as=system:serviceaccount:academy-build:toy-scheduler create pods/binding
kubectl auth can-i --as=system:serviceaccount:academy-build:toy-scheduler delete pods
```

:white_check_mark: **Expect:**

- With a rule removed: a `forbidden` error in the log naming the verb and resource you took away.
- With it restored: `yes`, then **`no`**.

**Why:** a scheduler that can delete pods could preempt, and yours has no business doing that.

### 6. Drive it

```sh
kubectl -n sched-lab create deployment inside --image=registry.k8s.io/pause:3.9 --replicas=4 \
  --dry-run=client -o yaml \
  | sed 's/^      containers:/      schedulerName: toy-scheduler\n      containers:/' \
  | kubectl -n sched-lab apply -f -
kubectl -n sched-lab get pods -l app=inside -o wide
```

:white_check_mark: **Expect:** four pods `Running`, bound by your scheduler.

**Why:** [the API server can't tell the difference](../../strands/build-mechanics.md#two-stages) between this and the `go run`. The identity change was the only real work, which is exactly why stage 1 wasn't a simulation.

### 7. Kill it and watch what replaces it

Delete the pod, not the Deployment:

```sh
kubectl -n academy-build delete pod -l app=toy-scheduler
kubectl -n sched-lab scale deployment inside --replicas=8
```

:white_check_mark: **Expect:**

- The replacement scheduler pod is scheduled by the **default** scheduler. Check that it doesn't name itself in `schedulerName`.
- A gap of some seconds in which the new `inside` pods simply wait. Nothing errors; they're pending with no event, which is [the silence you learned to read](24-a-pod-that-is-never-considered.md).

**Why:** a scheduler that schedules itself can't start on an empty cluster. The same argument is why the real `kube-scheduler` is a static pod rather than a Deployment.

## Takeaway

> A scheduler is a client that may create `pods/binding`. Everything else in its role is something you can justify line by line, or delete.

## Write down

- [ ] The API-call-to-rule derivation table, and the final rule count.
- [ ] The rule you removed, and the exact error it produced.
- [ ] The two `auth can-i` answers, and how long pods waited in step 7.
- [ ] One sentence on why the real scheduler isn't a Deployment.

## Clean up

```sh
kubectl -n sched-lab delete deployment inside
```

Leave the `toy-scheduler` Deployment running; [the lease lab](32-the-lease-changes-hands.md) scales it to two. **The topology stays.**

??? info "Resource notes"
    One small Go process now runs *inside* `pair` rather than on `forge`. That moves a few tens of MiB from one budget to the other and changes nothing at the ceiling. 7.5GB total.
