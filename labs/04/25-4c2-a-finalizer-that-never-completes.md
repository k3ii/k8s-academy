<a id="4c2-a-finalizer-that-never-completes"></a>
# 4.C2 — stuck in `Terminating`, cleared twice, once wrongly

!!! abstract "At a glance"
    **You will learn:** an object wedged by a finalizer can be diagnosed in three commands, and the two ways out aren't equivalent. Force-removing the finalizer deletes the object and **leaves behind exactly what the finalizer existed to remove**, which you then go and find. Fixing the cleanup deletes the object and the leftover. From `kubectl get`, the two outcomes look identical.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the finalizer](15-the-hand-wired-loop.md), [the ClusterRole you discovered](19-stage-2-and-the-role-you-write-yourself.md), which this drill breaks, and [the cross-namespace event](23-one-owner-may-be-the-controller.md) that justified the finalizer. This is [chaos drill 4.C2](../../phases/04-controllers.md#chaos).

## Why this matters

`Terminating` forever is the most common finalizer failure you'll meet, and the most-copied fix online is to delete the finalizer by hand. That fix always "works", which is the problem. This drill runs the wrong fix and the right fix side by side on two identical objects, so the difference is something you find, not something you're told.

## Setup

### 1. Run the in-cluster operator

The break is an authorization failure. The `go run` copy uses your admin kubeconfig, which can't be made to fail this way, so the operator must be the in-cluster one:

```sh
kubectl -n academy-build scale deploy academy-operator --replicas=1
# and stop the go run copy on forge
```

:white_check_mark: **Expect:** one `academy-operator` pod `Running`, and no operator process on `forge`.

### 2. Save the escape hatch before anything breaks

```sh
kubectl get clusterrole academy-operator -o json \
  | jq 'del(.metadata.resourceVersion, .metadata.uid, .metadata.creationTimestamp, .metadata.managedFields)' \
  > ~/academy-operator-clusterrole.bak.json
kubectl apply -f ~/academy-operator-clusterrole.bak.json
```

:white_check_mark: **Expect:** `clusterrole.rbac.authorization.k8s.io/academy-operator configured` (or `unchanged`). One `kubectl apply -f` of that file undoes the whole drill, and you've just tested it.

**Why:** the `jq` drops `resourceVersion`. A saved `resourceVersion` makes a later `apply` fail with a `Conflict`, because by then the role has changed. An escape hatch that fails when you need it is worse than none.

### 3. Create two identical victims

```sh
for n in wrongfix rightfix; do
  kubectl -n academy-lab apply -f - <<EOF
apiVersion: academy.k3ii.dev/v1alpha1
kind: Ensemble
metadata: {name: $n}
spec: {voices: 2, registryNamespace: academy-registry}
EOF
done
kubectl -n academy-registry get configmap ensemble-registry -o jsonpath='{.data}' ; echo
```

:white_check_mark: **Expect:** both `wrongfix` and `rightfix` keys in the registry. That's the state the finalizer is responsible for.

## Steps

### 1. Break the cleanup

Remove the verb the cleanup needs, `update` on `configmaps`, from the ClusterRole. Leave everything else intact:

```sh
kubectl edit clusterrole academy-operator
```

:white_check_mark: **Expect:** `clusterrole.rbac.authorization.k8s.io/academy-operator edited`.

**Why:** it's a one-word edit, and it's the most common real cause of this failure.

### 2. Delete both objects

```sh
kubectl -n academy-lab delete ensemble wrongfix --timeout=15s
kubectl -n academy-lab delete ensemble rightfix --timeout=15s
```

:white_check_mark: **Expect:** each prints `ensemble.academy.k3ii.dev "…" deleted`, then times out waiting: `error: timed out waiting for the condition`.

**Why:** **the delete already happened, as far as the client is concerned.** The request succeeded and the object is marked. What remains is the cluster refusing to finish.

### 3. Diagnose in three commands, before fixing anything

Write down the answer to each before running the next:

```sh
kubectl -n academy-lab get ensemble
kubectl -n academy-lab get ensemble wrongfix -o jsonpath='{.metadata.deletionTimestamp}{"\n"}{.metadata.finalizers}{"\n"}'
kubectl -n academy-build logs deploy/academy-operator --tail=30
```

:white_check_mark: **Expect:**

1. Both objects are still listed. (Custom resources don't show a `Terminating` status column; pods and namespaces do.)
2. A `deletionTimestamp` in the past, and one finalizer left: `["academy.k3ii.dev/registry-cleanup"]`.
3. A 403 that names the verb, the resource and the ServiceAccount: `configmaps "ensemble-registry" is forbidden: User "system:serviceaccount:academy-build:academy-operator" cannot update resource "configmaps" ... in the namespace "academy-registry"`.

**Why:** `deletionTimestamp` set plus a non-empty `finalizers` list is the complete diagnosis of *what*. The finalizer's name is the complete diagnosis of *who*. The operator's log says *why*.

### 4. The wrong fix, on `wrongfix` only

```sh
kubectl -n academy-lab patch ensemble wrongfix --type=merge -p '{"metadata":{"finalizers":null}}'
```

:white_check_mark: **Expect:** `wrongfix` disappears at once.

### 5. The right fix, for `rightfix`

```sh
kubectl apply -f ~/academy-operator-clusterrole.bak.json
```

:white_check_mark: **Expect:** `rightfix` disappears within a reconcile.

:warning: **If `rightfix` is still there after a minute,** its key is in the queue's rate-limited backoff from all the failed retries. The delay roughly doubles with each failure, up to 1000 s. Deleting the operator pod makes the new one reconcile it at once. That's safe: the reconcile is level-triggered.

### 6. Go and look for the damage

```sh
kubectl -n academy-registry get configmap ensemble-registry -o jsonpath='{.data}' ; echo
```

:white_check_mark: **Expect:** the `wrongfix` key is **still there**, with nothing left in the cluster that refers to it. The `rightfix` key is **gone**.

**Why:** both objects look the same from `kubectl get ensemble`. The difference shows only in the other namespace, which is the definition of a leak.

## Takeaway

> Force-removing a finalizer is a decision to accept the leak. It's only defensible once you've named what leaks.

Sometimes it's the right call: the controller is gone for good, and the object is blocking something. Here you can name the leak exactly.

## Write down

[The checklist's](../../phases/04-controllers.md#checklist) `Terminating` diagnosis:

- [ ] Which finalizer, and why it blocked.
- [ ] The three-command sequence that identified it.
- [ ] The leaked key you found after the wrong fix.
- [ ] The operator's 403 line, verbatim. It's the fastest path from symptom to cause you'll ever get for this failure.

??? question "Check yourself"
    The controller that owns a finalizer has been uninstalled for good. Is removing the finalizer by hand still wrong?

    ??? success "Answer"
        No, it's the only way out. But first name what the finalizer was going to clean up, and clean that up yourself, or accept the leak knowingly.

## Clean up

1. Confirm the ClusterRole is the restored one, and `kubectl -n academy-lab get ensemble` shows only `alpha`.
2. Remove the leaked `wrongfix` key from `ensemble-registry` by hand. That's the operational tax the wrong fix charged:

    ```sh
    kubectl -n academy-registry patch configmap ensemble-registry --type=json -p '[{"op":"remove","path":"/data/wrongfix"}]'
    ```

The topology stays up. [The namespace version of this failure](26-a-namespace-stuck-in-terminating.md) is next.
