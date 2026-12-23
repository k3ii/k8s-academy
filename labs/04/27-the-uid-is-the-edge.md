<a id="the-uid-is-the-edge"></a>
# The garbage collector matches on UID, and it checks before it deletes

!!! abstract "At a glance"
    **You will learn:** the edge in the garbage collector's graph is the owner's **UID**, not its name. A child whose owner reference names a live object with the wrong UID is deleted within seconds. And the collector doesn't trust its own graph for that decision: it asks the API server first. That's the rule [you learned by breaking it in 4.C4](12-4c4-act-before-the-cache-is-synced.md), followed by the component with the most destructive power in the control plane.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with the operator running in-cluster as [4.C2](25-4c2-a-finalizer-that-never-completes.md) left it. You need `alpha` in `academy-lab` with its three children. This lab answers [module 4.4's](../../phases/04-controllers.md#m4-4) `garbagecollector/graph.go` reading question and builds on [the owner-reference failures](23-one-owner-may-be-the-controller.md).

## Why this matters

An owner reference carries a name and a UID, and it's easy to assume the name is what counts. This lab shows the UID is the only thing the garbage collector matches on. It also shows the collector double-checks with a live read before it deletes anything, even though it holds a graph built from watches on every resource. That's the strongest argument you'll meet for doing the same in your own reconcile. This lab closes module 4.4. [Leader election](28-two-replicas-one-lease.md) is next.

## Steps

### 1. Read the node identity and the check

```sh
cd ~/src/kubernetes
git grep -n 'type node struct\|identity\|owners \[\]metav1.OwnerReference\|uidToNode' -- pkg/controller/garbagecollector/graph.go
git grep -n 'virtual\|attemptToDelete\|classifyReferences\|isDangling' -- pkg/controller/garbagecollector/garbagecollector.go
```

Answer two questions:

- **Which fields make up a node's `identity`**, and which one is the graph keyed by?
- When the collector meets a dependent whose owner it has never seen, what does it do *before* it decides the reference is dangling? Name the call.

:white_check_mark: **Expect:**

- `identity` is an `objectReference`: the owner-reference coordinates (`apiVersion`, `kind`, `name`, `uid`) plus `namespace`. The graph's map is `uidToNode`, keyed by **UID**. That's the edge.
- An owner it has never seen becomes a *virtual* node. Before calling it dangling, `isDangling` does a live `GET` of the owner by name through `gc.metadataClient`, then compares `owner.GetUID()` with the reference's UID. A `NotFound` **or a UID mismatch** both count as dangling.

**Why:** the one shortcut is `absentOwnerCache`, and that cache is only ever filled from one of those live reads. The graph alone never decides a delete.

### 2. Corrupt only the UID, with the operator stopped

Stop the operator first, so you see the deletion without the repair:

```sh
kubectl -n academy-build scale deploy academy-operator --replicas=0
```

Compare the two UIDs, then predict what happens to the child. In a second terminal, watch it:

```sh
kubectl -n academy-lab get configmap alpha-voice-1 -o jsonpath='{.metadata.ownerReferences[0].uid}{"\n"}'
kubectl -n academy-lab get ensemble alpha -o jsonpath='{.metadata.uid}{"\n"}'
kubectl -n academy-lab get configmap alpha-voice-1 -w
```

Now change only the UID in the owner reference. Keep the same name, kind and API version, and use a made-up but well-formed UUID:

```sh
kubectl -n academy-lab patch configmap alpha-voice-1 --type=json \
  -p '[{"op":"replace","path":"/metadata/ownerReferences/0/uid","value":"00000000-0000-0000-0000-000000000001"}]'
```

:white_check_mark: **Expect:** `alpha-voice-1` is deleted within seconds, by a component you didn't ask. A live `Ensemble` named `alpha` exists the whole time.

**Why:** the name was never what mattered. To the collector, the reference points at an object that doesn't exist.

### 3. Repeat it with the operator running

```sh
kubectl -n academy-build scale deploy academy-operator --replicas=1
```

Wait for `alpha-voice-1` to come back, then run the step 2 patch again.

:white_check_mark: **Expect:** the ConfigMap is deleted, then recreated on the operator's next reconcile. From outside it looks like a blip.

**Why:** this is why you ran it with the operator stopped first. The repair hides the deletion.

### 4. Delete the parent with `--cascade=orphan`, then recreate it

Predict first: will the new `alpha` claim the old children?

```sh
kubectl -n academy-lab delete ensemble alpha --cascade=orphan
kubectl -n academy-lab get configmaps -l academy.k3ii.dev/ensemble=alpha \
  -o custom-columns=NAME:.metadata.name,OWNERS:.metadata.ownerReferences
```

Recreate `alpha` with the same manifest as [lab 15](15-the-hand-wired-loop.md) (`voices: 3`, `registryNamespace: academy-registry`), then look again.

```sh
kubectl -n academy-lab get ensemble alpha -o jsonpath='{.metadata.uid}{"\n"}'
kubectl -n academy-lab get configmaps -l academy.k3ii.dev/ensemble=alpha \
  -o custom-columns=NAME:.metadata.name,OWNERS:.metadata.ownerReferences
```

:white_check_mark: **Expect:** the orphans have no owner references, and nothing connects them to the new `alpha`. It has a new UID. The new object adopts nothing.

**Why:** even if the references had survived, they would name the old UID. A name can be reused and a UID can't, which is exactly why the graph is built on the UID. Otherwise deleting and recreating a parent would silently hand it objects it never asked for. Adoption is your controller's job, as [lab 23](23-one-owner-may-be-the-controller.md) showed.

## Takeaway

> The garbage collector matches owners by UID, and it confirms an absence with a live read before it deletes. An object missing from a cache and an object missing from the cluster are different claims.

That's [4.C4's](12-4c4-act-before-the-cache-is-synced.md) rule, applied by the GC. Apply it in your own reconcile too.

## Write down

- [ ] The `identity` fields, with the UID named as the key.
- [ ] The live-read call site in `isDangling`, with its `file:line`.
- [ ] One sentence on why reusing a name doesn't re-adopt.

??? question "Check yourself"
    The GC's graph already shows that no node with the reference's UID exists. Why does it still do a `GET` before deleting?

    ??? success "Answer"
        The graph is built from watches and can lag behind the cluster. Deleting on the strength of a missing graph node would delete real children whenever the graph was behind, for example just after a restart. The live read turns "not in my cache" into "not in the cluster".

## Clean up

Make sure the operator is running. Then delete the orphans from step 4 (the `alpha-voice-N` ConfigMaps with no owner reference) and let the operator rebuild them, owned:

```sh
kubectl -n academy-build scale deploy academy-operator --replicas=1
kubectl -n academy-lab delete configmap alpha-voice-1 alpha-voice-2 alpha-voice-3 --ignore-not-found
kubectl -n academy-lab get configmaps -l academy.k3ii.dev/ensemble=alpha \
  -o custom-columns=NAME:.metadata.name,OWNERS:.metadata.ownerReferences
kubectl -n academy-registry get configmap ensemble-registry -o jsonpath='{.data}' ; echo
```

Confirm `alpha` has its three children and one registry key. **The topology stays.** [Leader election](28-two-replicas-one-lease.md) needs the operator running.
