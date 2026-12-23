<a id="the-line-that-enqueues-a-key"></a>
# The line that enqueues a key, and the line that pays for it

!!! abstract "At a glance"
    **You will learn:** in `sample-controller/controller.go`, the event handler puts a `namespace/name` key on the workqueue and drops the object it was handed. The worker then re-reads the object from the lister. You'll cite both lines, and name the failure the other design (enqueueing the object) produces.

    **Before you start:** no topology. This is a reading lab against the Kubernetes clone on [`forge`](../../strands/lab-topologies.md#build-guest) that [P3](../../phases/03-api-machinery.md) left there. It answers [module 4.1's](../../phases/04-controllers.md#m4-1) third reading question.

## Why this matters

Module 4.1 asks which line enqueues a *key* rather than the object, and why. This lab makes the answer falsifiable: two line numbers and a consequence. It is the [checklist's](../../phases/04-controllers.md#checklist) first falsifiable claim and one of [the capstone's](../../phases/04-controllers.md#capstone) required citations. [Lab 3](03-sample-controller-against-a-real-cluster.md) then runs the same code.

## Setup

### 1. Record the commit

```sh
ssh zain@10.10.10.125
cd ~/src/kubernetes && git log -1 --format='%H %cd' && git status --short
```

:white_check_mark: **Expect:** one sha and date, and a clean (or known) working tree.

**Why:** every `file:line` below is only true against that sha. That's [the archaeology standard](../../strands/source-archaeology.md#drills), and the reason the capstone re-checks its citations.

## Steps

### 1. Find the enqueue

```sh
git grep -n 'ObjectToName\|workqueue.TypedRateLimitingInterface\|c.workqueue.Add' \
  -- staging/src/k8s.io/sample-controller/controller.go
```

:white_check_mark: **Expect:**

- the `workqueue` field, typed `workqueue.TypedRateLimitingInterface[cache.ObjectName]`;
- in `enqueueFoo`, `cache.ObjectToName(obj)` followed by `c.workqueue.Add(objectRef)`;
- one `c.workqueue.AddRateLimited(objRef)` in the worker's error path.

**Why:** the queue's element type is `cache.ObjectName`, a namespace and a name. It has no field that could hold an object. Older trees used `cache.MetaNamespaceKeyFunc` and a `string` key; the idea is the same.

### 2. Find the re-read

It's in `syncHandler`, and it's a lister call, not a client call:

```sh
git grep -n 'func (c \*Controller) syncHandler\|Lister\.[A-Za-z]*(objectRef' \
  -- staging/src/k8s.io/sample-controller/controller.go
```

:white_check_mark: **Expect:** `syncHandler` takes an `objectRef cache.ObjectName`, and its first real line is `c.foosLister.Foos(objectRef.Namespace).Get(objectRef.Name)`.

### 3. Read what the update handler does with two objects

Find the line that makes step 2 *necessary rather than merely tidy*. The `UpdateFunc` registered for `Foo` receives both the old and the new object. Read what it does with them.

:white_check_mark: **Expect:** it ignores `old` and passes `new` to `enqueueFoo`, which reduces it to a key. Neither object reaches the worker.

### 4. Write the claim with real line numbers

Use this shape:

> `controller.go:NNN` puts the key on the queue. `controller.go:NNN` reads the object back from the lister. Between those two lines the object may have changed ⟨how many⟩ times, and the worker will act on ⟨which version⟩.

:white_check_mark: **Expect:** two real line numbers. The answers are "any number of" and "whatever the cache holds when the worker runs".

**Why:** this is the failure the other design produces. If the queue held objects, a burst of five updates would enqueue five objects, and your handler would run five times, four of them on state that's already history. With several workers, two of those versions could be processed at once and finish in either order. **The worker would act on a version of the object that no longer exists.** Enqueueing the key collapses the five into one unit of work, whose input is read when the work runs. The collapse is [lab 6](06-the-same-key-a-hundred-times.md); the freshness is this one.

## Takeaway

> The queue carries a name, not an object. The worker reads the object at the moment it works, so it never acts on a version that's already gone.

## Write down

- [ ] The two-line claim with its sha, in `journal/04-controllers.md`.
- [ ] Write it once, here, in the form the capstone wants.

## Clean up

Nothing to delete. No topology is up yet.

??? info "Resource notes"
    Nothing runs. `forge` stays at its normal 1536MB for the whole phase.
