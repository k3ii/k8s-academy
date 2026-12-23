<a id="one-owner-may-be-the-controller"></a>
# Three things an owner reference will not do for you

!!! abstract "At a glance"
    **You will learn:** three different components check an owner reference, by three different rules, and each fails visibly. The API server refuses two controlling owners. The garbage collector treats a parent in another namespace as missing, **deletes the child**, and says why in an event. And nothing adopts an existing object for you: that is your controller's job.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with the operator running and `alpha` reconciled. This is [module 4.4's](../../phases/04-controllers.md#m4-4) `controller-ref.md` reading question. The second failure is why [the registry entry](14-generate-the-clientset.md) needs a finalizer at all.

## Why this matters

Owner references look like a simple pointer from child to parent. In practice they're three contracts: validation when the object is written, the garbage collector's graph, and adoption by whichever controller claims the object. Seeing each one fail is what tells you which component to blame. The cross-namespace case is the one your design rests on: it's why the registry entry is cleaned up by your finalizer, not by the cluster.

## Steps

### 1. Give one child two controllers

Take one of `alpha`'s children and add a second owner reference with `controller: true`, pointing at anything:

```sh
kubectl -n academy-lab get configmap alpha-voice-1 -o yaml > /tmp/cm.yaml
# add a second ownerReference with controller: true, then:
kubectl -n academy-lab replace -f /tmp/cm.yaml
```

:white_check_mark: **Expect:** refused by validation, naming the field: `metadata.ownerReferences: Invalid value: ...: Only one reference can have Controller set to true. Found "true" in references for Ensemble/alpha and ...`.

**Why:** the rule isn't a convention controllers agree to honour. It's enforced where objects are written, so "who controls this" always has one answer.

### 2. Point a child at a parent in another namespace

Create a ConfigMap in `academy-registry` whose only owner reference points at `alpha`, which lives in `academy-lab`:

```sh
kubectl -n academy-registry create configmap stray --from-literal=x=1
AUID=$(kubectl -n academy-lab get ensemble alpha -o jsonpath='{.metadata.uid}')
kubectl -n academy-registry patch configmap stray --type=merge -p \
  "{\"metadata\":{\"ownerReferences\":[{\"apiVersion\":\"academy.k3ii.dev/v1alpha1\",\"kind\":\"Ensemble\",\"name\":\"alpha\",\"uid\":\"$AUID\"}]}}"
sleep 5
kubectl -n academy-registry get configmap stray
kubectl -n academy-registry get events --field-selector involvedObject.name=stray
```

:white_check_mark: **Expect:**

- The patch is accepted.
- Within seconds, `stray` is gone (`NotFound`), even though `alpha` still exists.
- A `Warning` event with reason `OwnerRefInvalidNamespace`: `ownerRef [academy.k3ii.dev/v1alpha1/Ensemble, namespace: academy-registry, name: alpha, uid: ...] does not exist in namespace "academy-registry"`.

**Why:** the garbage collector looks up a namespaced owner in the *child's* namespace. There is no `alpha` in `academy-registry`, so the owner counts as absent, and a child whose owners are all absent is garbage. The event is the GC saying it noticed the mismatch.

**This is the fact your finalizer exists to work around.** A cross-namespace owner reference doesn't just fail to clean up: it gets the child deleted at once. The registry entry can't be owned by its `Ensemble`, so your code has to remove it.

### 3. Leave an object that should be adopted

Delete `alpha`, create `alpha-voice-1` yourself with no owner reference, then recreate `alpha`:

```sh
kubectl -n academy-lab delete ensemble alpha
kubectl -n academy-lab wait --for=delete configmap/alpha-voice-1 --timeout=30s
kubectl -n academy-lab create configmap alpha-voice-1 --from-literal=hand=made
kubectl -n academy-lab apply -f - <<'EOF'
apiVersion: academy.k3ii.dev/v1alpha1
kind: Ensemble
metadata: {name: alpha}
spec: {voices: 3, registryNamespace: academy-registry}
EOF
kubectl -n academy-lab get configmap alpha-voice-1 -o jsonpath='{.metadata.ownerReferences}{"\n"}'
```

Watch the operator's log.

:white_check_mark: **Expect:** an empty owner list on `alpha-voice-1`. With deterministic names, the operator tries to create it and gets `AlreadyExists`. Depending on what you wrote in [lab 15](15-the-hand-wired-loop.md), it either errors forever or treats the existing object as satisfying the desired state without touching it.

**Why:** neither is adoption. **Adoption means taking ownership of an object you didn't create**, and it's a deliberate act: check the object has no controlling owner, then patch one in. `replica_set.go` does this in `claimPods`, through `controller_ref_manager.go`. A ReplicaSet must be able to take over pods that match its selector but have no controller, for example pods left behind when an earlier ReplicaSet was deleted with `--cascade=orphan`. Otherwise it would create duplicates beside them.

### 4. Decide what your operator does

Implement adoption or refuse it, and defend the choice.

:white_check_mark: **Expect:** the operator behaves as you decided, and you have a two-line argument for it.

**Why:** both answers are defensible, and they aren't the same operator. **An adopting controller can absorb objects it didn't make. That is powerful, and it's also how one controller ends up fighting another.**

## Takeaway

> Validation enforces one controller per object. The garbage collector deletes children whose owner is in another namespace. Adoption happens only if a controller does it on purpose.

## Write down

- [ ] The three failure messages, verbatim.
- [ ] Your adoption decision, with its argument.

Keep the cross-namespace event for [the finalizer drill](25-4c2-a-finalizer-that-never-completes.md), which breaks the code that exists because of it.

??? question "Check yourself"
    Why can't the registry entry simply carry an owner reference to its `Ensemble`?

    ??? success "Answer"
        It lives in a different namespace. The garbage collector looks for the owner in the entry's own namespace, doesn't find it, and deletes the entry straight away.

## Clean up

```sh
kubectl -n academy-registry delete configmap stray --ignore-not-found
```

Recreate `alpha` with `voices: 3` if you deleted it, and confirm the operator rebuilds its children and its registry key. The topology stays up.
