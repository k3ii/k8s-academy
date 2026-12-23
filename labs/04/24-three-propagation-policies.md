<a id="three-propagation-policies"></a>
# The same delete, three times, with three different meanings

!!! abstract "At a glance"
    **You will learn:** `Orphan`, `Background` and `Foreground` differ in *what is deleted first*, and only one makes the parent's disappearance mean anything about its children. For each, you'll predict whether the parent is gone when `kubectl delete` returns, what the children look like a second later, and which finalizer the API server adds to make it work.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with the operator running. You need [the owner references](23-one-owner-may-be-the-controller.md) whose behaviour these policies govern. This is [module 4.4's](../../phases/04-controllers.md#m4-4) `garbage-collection.md` reading question.

## Why this matters

`kubectl delete` hides a choice. The propagation policy decides whether children go before the parent, after it, or never. Two of the three are implemented with finalizers on the parent, the same mechanism your operator uses. Seeing the cluster do the set-work-remove dance for you is what makes your own finalizer read as a convention, not an invention.

## Setup

### 1. Create three identical parents

Three identical `Ensemble` objects, so the three runs are comparable:

```sh
for n in orphan background foreground; do
  kubectl -n academy-lab apply -f - <<EOF
apiVersion: academy.k3ii.dev/v1alpha1
kind: Ensemble
metadata: {name: $n}
spec: {voices: 3, registryNamespace: academy-registry}
EOF
done
kubectl -n academy-lab get configmaps | grep voice | wc -l
```

:white_check_mark: **Expect:** 12: nine new children plus `alpha`'s three.

## Steps

### 1. Predict all nine cells

Fill this in before running anything:

| Policy | Parent gone when the command returns? | Children a second later | Finalizer added to the parent |
|---|---|---|---|
| `--cascade=orphan` | | | |
| `--cascade=background` | | | |
| `--cascade=foreground` | | | |

:white_check_mark: **Expect:** a filled table, written down, before step 2.

### 2. Run the three deletes

Watch the parents in a second terminal, so you catch the intermediate states:

```sh
kubectl -n academy-lab get ensemble -w        # terminal 2
```

In terminal 1. `--wait=false` makes `kubectl` return as soon as the request is accepted. Without it, `kubectl` waits until the object is gone, and the first column of your table can't be answered:

```sh
kubectl -n academy-lab delete ensemble orphan     --cascade=orphan     --wait=false
kubectl -n academy-lab delete ensemble background --cascade=background --wait=false
kubectl -n academy-lab delete ensemble foreground --cascade=foreground --wait=false; \
  kubectl -n academy-lab get ensemble foreground -o jsonpath='{.metadata.finalizers}{"\n"}{.metadata.deletionTimestamp}{"\n"}'
sleep 3
kubectl -n academy-lab get configmaps
```

:white_check_mark: **Expect:**

- `foreground` is caught mid-delete: a `deletionTimestamp` and the `foregroundDeletion` finalizer. Your own `academy.k3ii.dev/registry-cleanup` may still be beside it, if the operator hasn't removed it yet.
- A few seconds later, all three parents are gone. `orphan-voice-1..3` remain. The `background-` and `foreground-` children are gone.

:warning: **If the `get` says `NotFound`,** the foreground delete finished first. Create `foreground` again and repeat that one line.

### 3. Read what each policy did

:white_check_mark: **Expect:**

- **`background`**: no extra finalizer. The parent goes as soon as your operator removes its own finalizer. The garbage collector then deletes the children on its own schedule.
- **`orphan`**: the API server adds the `orphan` finalizer. The garbage collector strips the owner reference from each child, then removes the finalizer, and the parent goes. The children stay.
- **`foreground`**: the API server adds `foregroundDeletion`. The parent **stays visible with a `deletionTimestamp`** while the garbage collector deletes the children, and only then goes.

**Why:** foreground is the only one that isn't fire-and-forget. It's the same three-step dance your finalizer does in [lab 15](15-the-hand-wired-loop.md): set, do the work, remove. Here the cluster does it for you.

### 4. Look at the orphans' owner references

```sh
kubectl -n academy-lab get configmap orphan-voice-1 -o jsonpath='{.metadata.ownerReferences}{"\n"}'
```

:white_check_mark: **Expect:** an empty line. The owner reference was **removed**.

**Why:** they aren't children of a missing parent. They aren't children at all, and nothing will ever clean them up.

### 5. Check the registry in all three runs

```sh
kubectl -n academy-registry get configmap ensemble-registry -o jsonpath='{.data}'; echo
```

:white_check_mark: **Expect:** no `orphan`, `background` or `foreground` keys. Only `alpha` is left.

**Why:** your finalizer ran in all three cases, because it's triggered by the `deletionTimestamp`, not by the policy. It ran even for `orphan`, where the ConfigMap children survived. **Your cleanup and the cluster's cascade are independent mechanisms that fire at the same moment.** Conflating them is how people write a finalizer that deletes children the GC was going to delete anyway, doing the work twice and racing itself.

## Takeaway

> `foregroundDeletion` and your own finalizer are the same mechanism: a name on the parent that holds it until some work is done. Only the owner of the work differs.

## Write down

[The checklist's](../../phases/04-controllers.md#checklist) propagation half:

- [ ] The nine-cell table, with predictions and outcomes.
- [ ] One sentence on the difference between `foregroundDeletion` and your own finalizer, given they're the same mechanism.

??? question "Check yourself"
    With `kubectl delete`'s default `--wait=true`, which policy makes the command take longest, and why?

    ??? success "Answer"
        `foreground`. `kubectl` waits until the parent is gone, and under `foregroundDeletion` the parent stays until the garbage collector has deleted its children.

## Clean up

```sh
kubectl -n academy-lab delete configmap -l academy.k3ii.dev/ensemble --ignore-not-found
kubectl -n academy-lab get configmaps
```

The orphans from the first run are the only litter this lab leaves, and they're litter because nothing owns them. The topology stays up.
