<a id="a-namespace-stuck-in-terminating"></a>
# A namespace that will not go, and the condition that says why

!!! abstract "At a glance"
    **You will learn:** a namespace stuck in `Terminating` reports its own cause in `status.conditions`. The condition tells *an object's finalizer is blocking* apart from *the API server cannot enumerate what is in here*. You'll produce the first, name the condition, and say what the second would look like. That matters because they need opposite responses.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with the in-cluster operator running. You need [4.C2](25-4c2-a-finalizer-that-never-completes.md), whose broken cleanup this reuses one level up, and its ClusterRole backup in `~/academy-operator-clusterrole.bak.json`. This is [objective 6](../../phases/04-controllers.md#objectives) and [module 4.4's](../../phases/04-controllers.md#m4-4) namespace-controller reading question.

## Why this matters

A namespace delete is a cascade the namespace controller runs for you: it deletes everything inside, waits until it's all gone, then removes its own `kubernetes` finalizer. If one object inside can't finish, the whole namespace waits. The symptom is always the same word, `Terminating`. The condition is what tells you whether to look inside the namespace or somewhere else in the cluster entirely.

## Setup

### 1. Give the operator something to clean up in a new namespace

```sh
kubectl create namespace academy-doomed
kubectl -n academy-doomed apply -f - <<'EOF'
apiVersion: academy.k3ii.dev/v1alpha1
kind: Ensemble
metadata: {name: resident}
spec: {voices: 2, registryNamespace: academy-registry}
EOF
kubectl -n academy-doomed get configmaps
kubectl -n academy-registry get configmap ensemble-registry -o jsonpath='{.data}'; echo
```

:white_check_mark: **Expect:** `resident-voice-1` and `resident-voice-2`, and a `resident` key in the registry.

**Why:** the operator holds a ClusterRole, so it reconciles every namespace, this one included. Confirm the children and the key exist before you break anything.

## Steps

### 1. Read the two questions from source first

```sh
cd ~/src/kubernetes
git grep -n 'NamespaceFinalizersRemaining\|NamespaceContentRemaining\|NamespaceDeletionContentFailure\|NamespaceDeletionDiscoveryFailure' \
  -- pkg/controller/namespace/
```

- **What must be empty before the namespace controller removes the `kubernetes` finalizer**, and how does it find out what is in the namespace at all?
- From **KEP-5080**: what ordering did ordered namespace deletion introduce, and which security failure was it fixing?

:white_check_mark: **Expect:**

- Every namespaced resource the API server serves must list as empty. The controller finds them through discovery: it asks the API server for every namespaced, deletable resource type, then deletes and lists each one.
- KEP-5080 deletes **pods first**, and waits for them to go before deleting the rest. Before it, a `NetworkPolicy` could be deleted while the pods it constrained were still running, so for a while they ran unconstrained. The `OrderedNamespaceDeletion` gate is GA since 1.34.

### 2. Break the cleanup and delete the namespace

Make the same one-word edit as [4.C2](25-4c2-a-finalizer-that-never-completes.md): remove `update` on `configmaps` from the ClusterRole. Then delete the namespace:

```sh
kubectl edit clusterrole academy-operator
kubectl delete namespace academy-doomed --timeout=20s
```

:white_check_mark: **Expect:** `namespace "academy-doomed" deleted`, then `error: timed out waiting for the condition`.

**Why:** as in 4.C2, the delete was accepted. What's left is the namespace controller waiting for the content to go.

### 3. Diagnose without guessing

```sh
kubectl get namespace academy-doomed -o jsonpath='{range .status.conditions[*]}{.type}: {.status} — {.message}{"\n"}{end}'
```

:white_check_mark: **Expect:** five conditions. The three failure ones are `False`. The two that matter are `True`:

- `NamespaceContentRemaining: True — Some resources are remaining: ensembles.academy.k3ii.dev has 1 resource instances`
- `NamespaceFinalizersRemaining: True — Some content in the namespace has finalizers remaining: academy.k3ii.dev/registry-cleanup in 1 resource instances`

**Why:** the condition names the finalizer and the resource type. It doesn't name the object. With one `Ensemble` here that's enough, but in a real namespace it often isn't.

### 4. Find the object with a hunt that always works

```sh
kubectl api-resources --verbs=list --namespaced -o name \
  | xargs -n1 kubectl get --show-kind --ignore-not-found -n academy-doomed
```

:white_check_mark: **Expect:** one line, `ensemble.academy.k3ii.dev/resident`. The ConfigMaps are already gone.

**Why:** this is the reflex worth building. The one-liner lists every namespaced resource the API server serves and asks each one. It's the same command whether the culprit is your CRD, a `PersistentVolumeClaim`, or something a service mesh installed.

### 5. Fix it the right way

```sh
kubectl apply -f ~/academy-operator-clusterrole.bak.json
kubectl get namespace academy-doomed -w
```

:white_check_mark: **Expect:** the namespace disappears on its own, but not instantly. Note the delay.

**Why:** two waits add up. The operator retries the key on its backoff, and the namespace controller re-checks a blocked namespace about every 8 seconds. The delay isn't a sign the fix failed. Nothing is retrying urgently, by design.

:warning: **If it's still there after a minute,** the operator's key is deep in backoff, as in 4.C2. Delete the operator pod so the new one reconciles at once.

## The other condition

**You've already met it from the other side.** If an `APIService` in the aggregation layer is unreachable, discovery fails for its group. The namespace controller then can't prove the namespace is empty, so it refuses to finish. It reports `NamespaceDeletionDiscoveryFailure: True — Discovery failed for some groups, 1 failing: ...` instead of a finalizer.

You broke an `APIService` on purpose in [P3's aggregation module](../../phases/03-api-machinery.md#m3-4), in [the out-of-process lab](../03/31-an-apiservice-routes-out-of-process.md). That broken discovery is exactly what would block every namespace delete. The response is the opposite of this lab's: nothing in the namespace is wrong, and the repair is elsewhere in the cluster.

**Two identical symptoms, two conditions, two unrelated repairs.** That's why reading the condition first is worth the ten seconds.

## The wrong fix

The most-copied command on the internet for this is clearing the namespace's `spec.finalizers` through the `finalize` subresource. It works: the namespace goes. Every object still inside stays in etcd, with nothing left to delete it.

This leak is worse than [4.C2's](25-4c2-a-finalizer-that-never-completes.md). The objects are still there, but nothing lists them: `kubectl get ns` no longer shows the namespace, so you have to know its name to look. And if anyone later creates a namespace with the same name, the old objects reappear in it.

## Takeaway

> `Terminating` is a symptom, not a diagnosis. The namespace's conditions are the diagnosis: a finalizer means look inside, a discovery failure means look elsewhere.

## Write down

- [ ] The two `True` conditions, verbatim.
- [ ] The step 4 command, as a reusable snippet.
- [ ] The KEP-5080 ordering, and the failure it fixed.
- [ ] One line contrasting the finalizer condition with the discovery-failure condition.

??? question "Check yourself"
    A namespace is stuck in `Terminating`, and its only `True` condition is `NamespaceDeletionDiscoveryFailure`. Where do you look first?

    ??? success "Answer"
        Not in the namespace. Run `kubectl get apiservices` and look for one that isn't `Available`. The namespace finishes once discovery works again.

## Clean up

Confirm `academy-doomed` is gone, `resident` is gone from the registry, and the ClusterRole is the restored one:

```sh
kubectl get namespace academy-doomed
kubectl -n academy-registry get configmap ensemble-registry -o jsonpath='{.data}'; echo
```

The topology stays up.

??? info "Resource notes"
    Nothing new.
