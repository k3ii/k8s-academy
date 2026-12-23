<a id="delete-a-managed-pod"></a>
# Chaos drill 1.C1 — delete a pod that something is watching

!!! abstract "At a glance"
    **You will learn:** to name the controller that recreated a deleted pod, and **the two values it compared**. You'll also see why deleting a pod is futile against a Deployment, while deleting the Deployment is not.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, with `deploy/web` at 3 replicas. You need [the static pod lab](04-static-pod-blip.md) for step 6.

## Why this matters

**[The gate names this drill](../../phases/01-operate-shallow.md#gate). If you can't say which controller acted and what it compared, you stay in P1.** You run it [by hand](../../strands/chaos.md#principle). There's no tool here, and none is needed. That's why the drill comes this early: it makes the reconcile loop something you watch, not something you're told about.

## Steps

### 1. Write your predictions first

There are five deletions. For each, write down what comes back, how quickly, with what name, and *which* controller acted:

- delete one pod
- delete all three pods at once
- delete the ReplicaSet
- delete the ReplicaSet with `--cascade=orphan`
- delete the Deployment

:white_check_mark: **Expect:** a five-row prediction table, written before you touch anything.

### 2. Run the five deletions

Keep a watch running in a second terminal:

```sh
kubectl get pods,rs,deploy -w
```

Run the deletions one at a time, and restore the state between each one.

:white_check_mark: **Expect:**

- A replacement pod arrives within one second. It has a fresh random suffix and the same `pod-template-hash`.
- Deleting the ReplicaSet is just as futile, one level up.
- Only deleting the Deployment ends the chain.

**Why:** the chain is owner references all the way down, and garbage collection walks them.

### 3. Find out who acted on the single-pod delete

```sh
kubectl get events --sort-by=.lastTimestamp | tail -5
NEW=$(kubectl get pods -l app=web --sort-by=.metadata.creationTimestamp -o name | tail -1)
kubectl get $NEW -o jsonpath='{.metadata.ownerReferences}' | jq
```

The event's source and the owner reference name two different objects. Both are correct. Say what each one means.

:white_check_mark: **Expect:** the actor is the **ReplicaSet controller**, not the Deployment controller.

**Why:** it compared two values: `rs.spec.replicas`, and the number of pods it currently sees that match `rs.spec.selector`. It has no record that a pod was deleted, and it needs none. The loop isn't event-driven in the usual sense.

### 4. Scale to zero and back

```sh
kubectl scale deploy/web --replicas=0
kubectl scale deploy/web --replicas=3
```

:white_check_mark: **Expect:** you can say which object's `spec` you changed, which object's `spec` changed *as a result*, and how many levels the change travelled.

### 5. Do the orphan case properly

After `--cascade=orphan`, the pods survive, and for a moment they have no owner. Watch what the Deployment does about it, then check who owns the pods now:

```sh
RS=$(kubectl get rs -l app=web -o name | head -1)
kubectl delete $RS --cascade=orphan
kubectl get rs,pods -l app=web
kubectl get rs -l app=web -o jsonpath='{.items[*].metadata.uid}{"\n"}'
kubectl get pods -l app=web -o jsonpath='{range .items[*]}{.metadata.ownerReferences[0].uid}{"\n"}{end}'
```

:white_check_mark: **Expect:**

- The Deployment creates a ReplicaSet with the **same name**, because the name ends in the pod-template-hash, and the template didn't change.
- No new pods start. The three old pods keep their names and ages.
- Their owner reference now points at the new ReplicaSet's UID. The new ReplicaSet **adopted** them.

**Why:** the ReplicaSet controller claims any pod that matches its selector and has no controller. The selector includes `pod-template-hash`, and the orphans still carry the same value.

Say what would have happened if the template had changed while the pods were orphaned. (The new hash wouldn't match their label, so nothing would adopt them. They would run unmanaged, and nothing would ever clean them up.)

### 6. Contrast with a static pod

Delete the mirror pod for `kube-scheduler`:

```sh
kubectl -n kube-system delete pod -l component=kube-scheduler
kubectl -n kube-system get pods -l component=kube-scheduler -w
```

:white_check_mark: **Expect:** no controller recreates it, and it comes back anyway.

There are two mechanisms here, and two different answers to "what put it back?". Name both.

## Takeaway

> The ReplicaSet controller compares `spec.replicas` with the pods it sees matching its selector, and closes the gap. It doesn't need to know what you deleted.

## Write down

- [ ] The five-row prediction table, with the actual results beside it.
- [ ] The sentence the gate asks for: which controller acted, and what it compared. [The checklist](../../phases/01-operate-shallow.md#checklist) asks for the same claim in a form you could prove wrong.

## Clean up

Check that no pod from step 5 is left without an owner, and delete any that is. Put `deploy/web` back to 3 replicas. The topology stays up.
