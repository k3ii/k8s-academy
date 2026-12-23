<a id="how-a-crd-gets-its-storage"></a>
# Where a CRD's REST storage comes from at runtime

!!! abstract "At a glance"
    **You will learn:** a built-in resource's storage is wired up at apiserver startup. A CRD's is built on demand, cached, and torn down when the CRD changes. You'll name the type that holds that cache, its key, and the event that invalidates an entry, each with a `file:line`.

    **Before you start:** the instrumented tree on [`forge`](../../strands/lab-topologies.md#build-guest) from [lab 2](02-every-flag-located-in-source.md), for the reading. The [`pair`](../../strands/lab-topologies.md#pair) cluster stays up, and is used only for the check in step 5.

## Why this matters

[Lab 12](12-what-a-strategy-decides.md) read the built-in side of this: `registry/generic/registry/store.go`, reached through a hand-written strategy. The question here is what plays the strategy's part when nobody wrote one. The answer explains why you can add a printer column to a CRD with no restart, and why a CRD deleted and recreated with the same name is a different thing to the apiserver.

## Steps

### 1. Read the handler for three things

Read `staging/src/k8s.io/apiextensions-apiserver/pkg/apiserver/customresource_handler.go`. It's long. Read it for three things and skip the rest:

- The `ServeHTTP` method: how a request for `/apis/academy.k3ii.dev/v1/widgets` finds anything at all, when no route for it was registered at startup.
- `getOrCreateServingInfoFor`: the construction path, and the lock around it.
- The informer event handlers: what happens to a cached entry when the CRD object is updated. They're registered in the handler's constructor, `NewCustomResourceDefinitionHandler`, near the top of the file. Follow `updateCustomResourceDefinition` and `removeDeadStorage`.

:white_check_mark: **Expect:** you can say, in one sentence each, how a request finds its storage, when storage is built, and what throws it away.

### 2. Answer five questions with a `file:line`

Use your clone, at [the sha you recorded in lab 2](02-every-flag-located-in-source.md):

| Question | Where the answer is |
|---|---|
| What type holds the per-CRD storage, and what is it keyed by? | the field, not the accessor |
| What is built per version, and what is shared across versions? | the construction path |
| Which struct plays `pkg/registry/core/pod/strategy.go`'s part for a CRD? | name it, and say what it reads its behaviour from instead of Go code |
| What invalidates an entry, and what does *not*? | the event handlers |
| Where is the conversion webhook you built called from? | follow it from the storage, not from the handler |

:white_check_mark: **Expect:**

- The storage is per CRD **and per version**, keyed by the CRD's **UID**, not its name. A CRD deleted and recreated with the same name is a different key, and that's deliberate.
- The strategy's part is played by a struct that reads its behaviour from the CRD's schema at runtime, not from compiled Go. That's the whole difference between the two paths, in one sentence.

:warning: **The invalidation row has a trap.** Not every update to the CRD tears the entry down. Updates that don't change anything about serving are ignored. Find the comparison that decides which is which.

### 3. Find where CEL rules are evaluated

From the struct in row 3, find where `x-kubernetes-validations` rules are evaluated. They aren't evaluated in that struct.

:white_check_mark: **Expect:** the name of the package that evaluates them, and how the struct reaches it.

### 4. Compare with the built-in path

In `pkg/registry/core/pod/storage/storage.go`, find where `NewStorage` is called from, and follow it up to `cmd/kube-apiserver/app/server.go`. Write one sentence contrasting *when* the two happen.

:white_check_mark: **Expect:** built-in storage is built once, while the apiserver starts. A CRD's is built the first time a request needs it, and again after each invalidation.

### 5. Check the claim on the running cluster

Change the CRD in a way that must invalidate the cache: add a printer column to `v1`. Create a `v1` Widget to show it on, and ask for `v1` explicitly, because plain `widgets` means `v2`, the newest version:

```sh
kubectl -n tenant apply -f - <<'YAML'
apiVersion: academy.k3ii.dev/v1
kind: Widget
metadata: {name: columns}
spec: {size: medium}
YAML
kubectl -n tenant get widgets.v1.academy.k3ii.dev -o wide    # before
kubectl patch crd widgets.academy.k3ii.dev --type=json \
  -p '[{"op":"add","path":"/spec/versions/0/additionalPrinterColumns","value":[{"name":"Size","type":"string","jsonPath":".spec.size"}]}]'
kubectl -n tenant get widgets.v1.academy.k3ii.dev -o wide    # after
```

:white_check_mark: **Expect:** the `SIZE` column appears in the second listing, showing `medium`, with no restart and no delay you can notice.

**Why:** the patch changed the CRD's `spec`, so the cached storage was thrown away and rebuilt on the next request. Compare that with what adding a field to a built-in type costs: a code change, a rebuild and a restart.

## Takeaway

> A CRD's storage is built on first use, keyed by UID, and rebuilt when the CRD's spec or accepted names change. That's why CRDs change at runtime and built-in types don't.

## Write down

- [ ] The five `file:line` answers.
- [ ] The row-3 struct's name.
- [ ] The sentence from step 4.
- [ ] The UID-keying detail, and why it isn't a bug.

??? question "Check yourself"
    You add a label to the CRD object. Is the cached storage torn down?

    ??? success "Answer"
        No. `updateCustomResourceDefinition` ignores updates where neither `spec` nor `status.acceptedNames` changed. A label, or a status condition, leaves the cache alone.

## Clean up

```sh
kubectl patch crd widgets.academy.k3ii.dev --type=json \
  -p '[{"op":"remove","path":"/spec/versions/0/additionalPrinterColumns"}]'
kubectl -n tenant delete widgets.academy.k3ii.dev columns
```

Nothing else was created. The topology stays up. [Lab 31](31-an-apiservice-routes-out-of-process.md) needs it.
