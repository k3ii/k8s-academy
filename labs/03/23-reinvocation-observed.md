<a id="reinvocation-observed"></a>
# The webhook that has to run twice, and the pod that proves it

!!! abstract "At a glance"
    **You will learn:** with two mutating webhooks, where the second adds a container the first would have fixed, `reinvocationPolicy: Never` lets through a pod that breaks the first webhook's rule. `IfNeeded` doesn't. Your prediction table from [lab 15](15-why-a-mutating-webhook-reruns.md) either survives this or it doesn't.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), with [lab 22's mutating webhook](22-the-mutating-webhook-cert-manager-signs.md) running. Your [lab 15](15-why-a-mutating-webhook-reruns.md) prediction table must be written **before** you run this lab.

## Why this matters

Lab 15 stated the reinvocation rule from the code. Here you watch it decide whether a pod is admitted. One webhook alone never needs to re-run. You need a second one that changes the object after the first has finished. That's what this lab builds. [Lab 24](24-matchconditions-stop-the-call.md) then narrows which requests reach your webhooks at all.

## Setup

### 1. Add a sidecar route to the mutating binary

Add a second route to the **same** binary. There's no new artifact, only a rebuild:

- `/mutate-sidecar`: append a container named `sidecar`, image `busybox`, **with no resource limits**, to any pod that doesn't already have one.

### 2. Register it after `academy-mutator`

Register the route as a second `MutatingWebhookConfiguration` named `academy-sidecar`. Reuse the same Service, Secret and `inject-ca-from` annotation.

The apiserver calls webhook configurations in order of the configuration object's **name**, so you have to choose the names. `academy-mutator` sorts before `academy-sidecar`.

## Steps

### 1. Confirm the order

```sh
kubectl get mutatingwebhookconfigurations -o name | sort
```

:white_check_mark: **Expect:** `academy-mutator` listed before `academy-sidecar`.

**Why:** the apiserver sorts configurations by name before calling them (`sort.SliceStable(..., ByName)` in `mutating_webhook_manager.go`). Don't rely on creation order.

### 2. Create a pod with `academy-mutator` at `Never`

`academy-mutator` is at its default `reinvocationPolicy`, which is `Never`:

```sh
kubectl -n tenant run r1 --image=busybox --restart=Never
```

:white_check_mark: **Expect:** the create is **refused** by `memlimit.academy.local`, the validating webhook, naming the `sidecar` container. `r1` doesn't exist.

**Why:** `academy-mutator` ran first and added `64Mi` to the only container there was. Then `academy-sidecar` added a container with no limit. `Never` meant `academy-mutator` didn't run again, so the validating webhook saw a container with no limit. The two mutating webhooks produced an object the validating webhook refused, and no single component was wrong.

### 3. Set `IfNeeded` on `academy-mutator` only

Set `reinvocationPolicy: IfNeeded` on `academy-mutator`, then repeat with a new name:

```sh
kubectl -n tenant run r2 --image=busybox --restart=Never
kubectl -n tenant get pod r2 -o jsonpath='{range .spec.containers[*]}{.name}={.resources.limits.memory}{"\n"}{end}'
```

:white_check_mark: **Expect:** `r2` is created with two containers, both with `64Mi`.

### 4. Count the calls per pod

```sh
kubectl -n academy-build logs deploy/academy-mutator | grep '/mutate-pods' | grep -w r2
kubectl -n academy-build logs deploy/academy-mutator | grep '/mutate-sidecar' | grep -w r2
```

:white_check_mark: **Expect:** `/mutate-pods` logged **twice** for `r2`, and `/mutate-sidecar` once.

**Why:** the sidecar changed the object after `academy-mutator` had seen it, and `academy-mutator` had opted in, so the second pass called it again.

:warning: **Count per pod name, not per `AdmissionReview` uid.** The apiserver makes a new `request.uid` for every single webhook call (`uuid.NewUUID()` in `CreateAdmissionObjects`, `webhook/request/admissionreview.go`). The two calls for `r2` have two different uids.

### 5. Set `IfNeeded` on both, and predict whether it loops

Set `IfNeeded` on `academy-sidecar` too. **Predict first:** does this loop? Then create a third pod and count again:

```sh
kubectl -n tenant run r3 --image=busybox --restart=Never
kubectl -n academy-build logs deploy/academy-mutator | grep -E '/mutate-(pods|sidecar)' | grep -w r3
```

:white_check_mark: **Expect:** no loop. `r3` is created with two `64Mi` containers. Both routes are logged **twice** for `r3`. The sidecar's second call adds nothing.

**Why:** the whole mutating chain runs at most twice. `reinvoker.Admit` in `admission/reinvocation.go` calls it a second time and then returns, whatever happens during that pass. If your lab 15 answer was "it stops when nothing changes", correct it here: nothing about the second pass depends on the object settling.

The sidecar runs twice even though it's last. In the second pass, `academy-mutator` changed the object again (it added `64Mi` to the sidecar). That marks every earlier `IfNeeded` webhook for reinvocation, including `academy-sidecar`, which comes later in the same pass. This is row C of your table.

## Takeaway

> `IfNeeded` buys one more call, only after a later change. The chain never runs a third time, so the handler must be idempotent.

## Write down

- [ ] The per-pod call counts for `r2` and `r3`.
- [ ] Whether your three-row prediction table was right. If not, **which row, and why**.
- [ ] One sentence for a webhook author: what must be true of a handler for `IfNeeded` to be safe to set.

??? question "Check yourself"
    In step 5, why doesn't the sidecar's second call trigger a third pass?

    ??? success "Answer"
        Its second call doesn't change the object, and even if it did, there is no third pass. `reinvoker.Admit` runs the chain once more at most.

## Clean up

```sh
kubectl -n tenant delete pod r2 r3 --ignore-not-found
kubectl delete mutatingwebhookconfiguration academy-sidecar
```

Set `academy-mutator` back to `reinvocationPolicy: Never`, so later labs have one fewer moving part. Keep the `/mutate-sidecar` route in the code. The topology stays up.
