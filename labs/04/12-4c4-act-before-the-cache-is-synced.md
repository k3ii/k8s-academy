<a id="4c4-act-before-the-cache-is-synced"></a>
# 4.C4 — a controller with an empty cache concludes nothing should exist

!!! abstract "At a glance"
    **You will learn:** the dangerous shape isn't "the cache is stale", it's "the cache is *empty and believed*". A reconcile that deletes what it can't find, run before `WaitForCacheSync`, deletes everything. It does so with no error, no retry and no metric, because from inside the process the run was a complete success.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, with the 50 seed ConfigMaps left in `academy-lab` by [lab 11](11-what-hassynced-actually-promises.md). Everything this drill destroys lives in `academy-lab` and nowhere else.

## Why this matters

This is chaos drill [4.C4](../../phases/04-controllers.md#chaos), and it's why objective 2 exists. A controller that acts before its cache has synced sees an empty world and believes it. Nothing fails, so nothing alerts. The second half shows the same blindness after sync, at a smaller scale: the cache doesn't contain your own write yet. [Lab 22](22-expectations-or-over-create.md) builds the defence against that.

## Setup

### 1. Make the restore one line, and test it now

This drill deletes objects on purpose, so set up the escape hatch first:

```sh
seed() { for i in $(seq 1 50); do kubectl -n academy-lab create configmap seed-$i --from-literal=n=$i >/dev/null; done; }
kubectl -n academy-lab get configmap --no-headers | wc -l
```

:white_check_mark: **Expect:** `51`: the fifty seeds plus `kube-root-ca.crt`.

Nothing outside `academy-lab` is touched by anything below. Confirm that by reading your reconcile's namespace argument **before** you run it, not after.

## Steps

### 1. Write a ten-line reconcile that trusts the cache

This is the shape half the operators in the world have: *the API is truth, the cache is the desired set, delete the difference*.

```go
informer := factory.Core().V1().ConfigMaps()
lister := informer.Lister()
factory.Start(stop)
// NO WaitForCacheSync here. That is the drill.

live, _ := cs.CoreV1().ConfigMaps("academy-lab").List(ctx, metav1.ListOptions{})
for _, cm := range live.Items {
    if _, err := lister.ConfigMaps("academy-lab").Get(cm.Name); apierrors.IsNotFound(err) {
        fmt.Println("DELETE (not in cache)", cm.Name)
        _ = cs.CoreV1().ConfigMaps("academy-lab").Delete(ctx, cm.Name, metav1.DeleteOptions{})
    }
}
```

:white_check_mark: **Expect:** it builds. Check the namespace in all three calls says `academy-lab`.

### 2. Run it and count what's left

Run the program, then:

```sh
kubectl -n academy-lab get configmap --no-headers | wc -l
```

:white_check_mark: **Expect:**

- A `DELETE (not in cache)` line for every ConfigMap, `kube-root-ca.crt` included, and exit status `0`.
- A count of `1`: only `kube-root-ca.crt`, which the controller-manager has already put back.

**Why:** the lister was empty, so every live object looked unwanted. The only trace is your own print. Without it you'd have nothing: no API error, no event on any object, nothing in the audit log that tells this apart from an intentional cleanup.

:warning: **If you see fewer `DELETE` lines than objects**, the informer finished its initial sync partway through the loop, and the later `Get` calls found their objects. That's a race, not a fix. Run it again after `seed`.

### 3. Re-seed, add the wait, and run again

```sh
seed
```

Insert this line immediately after `factory.Start`, then run it again:

```go
cache.WaitForCacheSync(stop, informer.Informer().HasSynced)
```

:white_check_mark: **Expect:** no `DELETE` lines. The count stays at `51`.

### 4. Re-read your own write from the cache

Keep the sync in place. Have the reconcile **create** `seed-99`, then immediately re-read it from the lister and, if it's absent, create it again. Run it once.

:white_check_mark: **Expect:** the second create fails with `AlreadyExists`, and that failure is the good outcome.

**Why:** the cache doesn't contain your own write yet, so a reconcile that checks its work by re-reading the cache concludes the work didn't happen. Deterministic names turn that into a harmless `AlreadyExists`. Generated names turn it into a duplicate. The tree avoids both with `ControllerExpectations`, which is [lab 22](22-expectations-or-over-create.md). It exists because of this three-line experiment.

## Takeaway

> `WaitForCacheSync` before the first reconcile, and never treat "absent from the cache" as "absent from the cluster" for a destructive decision.

The first is one line. The second is a design rule with no compiler behind it. That's why [module 4.4's](../../phases/04-controllers.md#m4-4) exemplar reconciles against owner references rather than against absence.

## Write down

- [ ] The `DELETE` counts from steps 2 and 3.
- [ ] One sentence answering [module 4.2's](../../phases/04-controllers.md#m4-2) question about why acting before sync is wrong, phrased as the incident it causes rather than the rule it breaks.

## Clean up

```sh
kubectl -n academy-lab delete configmap --all
```

The topology stays up. It's idle for [lab 13](13-the-same-drawing-corrected.md), which needs no cluster, and busy again from [the generated clientset](14-generate-the-clientset.md) onward.

??? info "Resource notes"
    Nothing new: 50 tiny ConfigMaps, created and destroyed twice.
