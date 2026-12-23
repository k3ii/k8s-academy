<a id="what-a-strategy-decides"></a>
# The fields the generic path could not have known to drop

!!! abstract "At a glance"
    **You will learn:** a `RESTCreateStrategy` silently throws away parts of the object you send. Which parts is per-resource knowledge that the generic store doesn't have. Send a Pod with a filled-in `status` and the stored status is reset. Send the same status through the `status` subresource and it's kept.

    **Before you start:** `forge` only, with [the apiserver from lab 5](05-hand-start-an-apiserver.md) running. No topology. This lab opens the box [lab 8](08-the-order-of-calls-in-create-go.md) left closed: `BeforeCreate` runs inside `storage.Create`, and `BeforeCreate` is where the strategy is consulted.

## Why this matters

The generic store (`staging/src/k8s.io/apiserver/pkg/registry/generic/registry/store.go`) handles every resource the same way. It can't know that a Pod's `status` belongs to the kubelet, or which `spec` fields may change after creation. That knowledge lives in each resource's strategy. You'll see three behaviours for three writes to the same object: kept, silently dropped, and explicitly refused. Being able to say which is which without experimenting is what a strategy is for. It's also the most common surprise for anyone writing a controller. Background: [module 3.1's strategy question](../../phases/03-api-machinery.md#m3-1).

## Setup

### 1. Make sure the `default` ServiceAccount exists

The `ServiceAccount` admission plugin is on by default. It refuses any Pod whose ServiceAccount doesn't exist. On a normal cluster the controller-manager creates `default` in every namespace, but none is running here:

```sh
kubectl --context=admin -n default get serviceaccount default \
  || kubectl --context=admin -n default create serviceaccount default
```

:white_check_mark: **Expect:** either the ServiceAccount is listed, or `serviceaccount/default created`.

:warning: **If you skip this**, every Pod create in this module fails with `error looking up service account default/default: serviceaccount "default" not found`. [Lab 13](13-toggle-a-built-in-plugin.md) explains which plugin says that.

## Steps

### 1. Read the strategy before you run anything

Open `pkg/registry/core/pod/strategy.go` in your clone and answer:

- What does `PrepareForCreate` do to `pod.Status`, in one statement?
- What does `PrepareForUpdate` protect that `PrepareForCreate` doesn't have to?
- For Pods, what do `Canonicalize`, `AllowCreateOnUpdate` and `AllowUnconditionalUpdate` return? What would change if `AllowCreateOnUpdate` were true?

:white_check_mark: **Expect:** `PrepareForCreate` replaces the whole status with `Phase: Pending` plus a computed `QOSClass`. `PrepareForUpdate` copies the old status over the new one.

### 2. Submit a Pod that lies about its own status

```sh
kubectl --context=admin create -f - <<'YAML'
apiVersion: v1
kind: Pod
metadata: {name: liar, namespace: default}
spec:
  nodeName: nodeX
  containers: [{name: c, image: busybox}]
status:
  phase: Running
  message: "I am definitely running"
  podIP: 10.0.0.99
YAML
```

:white_check_mark: **Expect:** `pod/liar created`. No error and no warning.

### 3. Read back what survived

```sh
kubectl --context=admin get pod liar -o jsonpath='{.status}{"\n"}'
```

:white_check_mark: **Expect:** `phase` is `Pending`, plus `qosClass: BestEffort`. `message` and `podIP` are gone.

**Why:** the write succeeded and part of it was dropped. That's a different contract from validation, which would have refused the request.

### 4. Write the same status through the subresource

The `status` subresource is a different endpoint with a different strategy:

```sh
kubectl --context=admin patch pod liar --subresource=status --type=merge \
  -p '{"status":{"phase":"Running","message":"I am definitely running","podIP":"10.0.0.99"}}'
kubectl --context=admin get pod liar -o jsonpath='{.status}{"\n"}'
etcdctl --endpoints=http://127.0.0.1:2379 get /registry/pods/default/liar | strings | grep -i running
```

:white_check_mark: **Expect:** the status is exactly what you sent, and `Running` now appears in the bytes stored in etcd.

**Why:** same object, same fields, different endpoint. The only difference is which strategy the registry consulted. `podStatusStrategy.PrepareForUpdate` copies the old `spec` instead of the old `status`.

### 5. Try the reverse: change the spec through the main resource

First the image, then `nodeName`:

```sh
kubectl --context=admin patch pod liar -p '{"spec":{"containers":[{"name":"c","image":"alpine"}]}}'
kubectl --context=admin get pod liar -o jsonpath='{.spec.containers[0].image}{"\n"}'
kubectl --context=admin patch pod liar --type=merge -p '{"spec":{"nodeName":"nodeY"}}'
```

:white_check_mark: **Expect:**

- The image patch succeeds, and the image is now `alpine`.
- The `nodeName` patch is **refused**, not dropped: `spec: Forbidden: pod updates may not change fields other than ...`.

**Why:** the image patch uses the default strategic merge patch, which merges the container by `name`. A `--type=merge` patch would replace the whole `containers` list, lose the token `volumeMount` the ServiceAccount plugin added, and be refused too.

:warning: **Don't generalise from the image.** The refusal message lists the few `spec` fields a Pod allows you to change after creation (container and init container images, `activeDeadlineSeconds`, added tolerations, one `terminationGracePeriodSeconds` case). Almost everything else is fixed.

## Takeaway

> A strategy decides, per resource, which fields a write may set: some are kept, some are silently dropped, some are refused. The generic store can't know any of this.

## Write down

- [ ] The three-behaviour table: field · endpoint · kept / dropped / refused.
- [ ] The statement in `PrepareForCreate` that does the dropping.
- [ ] One sentence naming what the generic store would have to be told to do this itself. That sentence answers *"what does a strategy decide that the generic path can't?"*

## Clean up

```sh
kubectl --context=admin delete pod liar --force --grace-period=0
```

`--force` is needed because no kubelet exists to confirm the Pod has stopped. **The apiserver and etcd stay up.** [Module 3.2](../../phases/03-api-machinery.md#m3-2) runs on the same two processes. Keep the `default` ServiceAccount. No topology is up.
