<a id="what-hassynced-actually-promises"></a>
# `HasSynced` is a promise about one moment, not about being current

!!! abstract "At a glance"
    **You will learn:** `HasSynced` turns true once every object from the *initial* list has been popped from the queue. It doesn't promise your handlers have finished with them, and it doesn't promise the store matches the server at any later moment. You'll cite the two functions that implement it and time the flip against your own log.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up and `academy-lab` is empty after [lab 10](10-the-410-under-your-own-informer.md). You need [the probe](10-the-410-under-your-own-informer.md) and [module 4.2's](../../phases/04-controllers.md#m4-2) `shared_informer.go` reading question.

## Why this matters

Every controller waits for `HasSynced` before its first reconcile. Most people read it as "the cache is ready and current". It means something narrower, and the gap is where real bugs live. This lab shows each of the three things it does not promise, so that [the drill in lab 12](12-4c4-act-before-the-cache-is-synced.md) and the over-creation in [lab 22](22-expectations-or-over-create.md) have a cause you've seen.

## Setup

### 1. Seed the namespace

Make the initial list big enough to watch:

```sh
for i in $(seq 1 50); do kubectl -n academy-lab create configmap seed-$i --from-literal=n=$i >/dev/null; done
kubectl -n academy-lab get configmaps --no-headers | wc -l
```

:white_check_mark: **Expect:** `51`. The fifty seeds plus `kube-root-ca.crt`, which the controller-manager puts in every namespace and puts back if you delete it.

## Steps

### 1. Read both halves

The informer's `HasSynced` delegates to its queue, and the queue counts something specific:

```sh
cd ~/src/kubernetes
git grep -n 'func (s \*sharedIndexInformer) HasSynced\|func (c \*controller) HasSynced\|func WaitForCacheSync' -- staging/src/k8s.io/client-go/tools/cache/
git grep -n 'func (f \*DeltaFIFO) HasSynced\|initialPopulationCount\|populated' -- staging/src/k8s.io/client-go/tools/cache/delta_fifo.go
git grep -n 'func (f \*RealFIFO) HasSynced' -- staging/src/k8s.io/client-go/tools/cache/the_real_fifo.go
```

Answer in writing: **what is counted down to zero**, and when it reaches zero relative to (a) the list returning, (b) your handler being called for the last listed object, and (c) that handler *finishing*.

:white_check_mark: **Expect:**

- `sharedIndexInformer.HasSynced` → `controller.HasSynced` → the queue's `HasSynced`, which is `populated && initialPopulationCount == 0`.
- `initialPopulationCount` is set by the first `Replace` to the number of keys it queued, and `Pop` decrements it **before** it calls your function.
- In 1.35 a shared informer's queue is `RealFIFO` (`the_real_fifo.go`), because the `InOrderInformers` feature is on by default. It keeps the same counter. Your probe uses `DeltaFIFO` directly.

### 2. Add two lines to the probe

Move the four-second sleep *inside* the `Pop` function this time. Lab 8 kept it outside, so deltas could pile up; here you want to see what the lock does. Then add a goroutine that polls the FIFO and prints the first `true`, and print `isInInitialList` inside the `Pop` function:

```go
go func() {
    for !fifo.HasSynced() { time.Sleep(10 * time.Millisecond) }
    fmt.Println("SYNCED", time.Now().Format("15:04:05.000"))
}()
```

:white_check_mark: **Expect:** the probe builds.

### 3. Restart the probe and watch the flip

:white_check_mark: **Expect:**

- 51 `POP` lines, four seconds apart, each with `isInInitialList=true`.
- `SYNCED` appears about four seconds **after** the last `POP`: once its sleep has ended.
- Possibly a `Trace` line: `"DeltaFIFO Pop Process" … Reason:slow event handlers blocking the queue`.

**Why:** the counter hit zero when the last key was popped, before your function ran. But `Pop` holds the FIFO's lock while your function runs, so `HasSynced()` can't read the counter until your function returns. In this probe, the store, the counter and the handler all sit behind one lock.

### 4. Move the slow work off the `Pop` loop

A shared informer doesn't run your handlers inside `Pop`. It updates the indexer, hands each notification to a listener goroutine, and returns. Do the same: keep `applyToIndexer` inside `Pop`, send the key to a buffered channel (`make(chan string, 1000)`), and move the four-second sleep to a goroutine that reads that channel and prints `DONE <key>`. Restart the probe.

:white_check_mark: **Expect:** all 51 `POP` lines arrive within a second, `SYNCED` follows them at once, and the `DONE` lines keep coming for about 200 seconds after it.

**Why:** this is the shape of a real controller. `HasSynced` says the store is complete. It says nothing about the handlers, which are still catching up. That's fine, because the reconcile reads the store, and the handlers only enqueue keys. If you do need "my handler has seen every initial object", that's a different promise: the `HasSynced` of the registration that `AddEventHandler` returns.

### 5. Show that `HasSynced` says nothing about now

After `SYNCED`, have the probe create a ConfigMap `fresh` and check the indexer twice: at once, then 50 milliseconds later:

```go
cs.CoreV1().ConfigMaps("academy-lab").Create(context.TODO(), &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: "fresh"}}, metav1.CreateOptions{})
_, now, _ := idx.GetByKey("academy-lab/fresh")
time.Sleep(50 * time.Millisecond)
_, later, _ := idx.GetByKey("academy-lab/fresh")
fmt.Println("FRESH now:", now, "later:", later)
```

:white_check_mark: **Expect:** `FRESH now: false`. `later` is usually `true` on an idle LAN, and `false` if the `Pop` loop is backed up.

**Why:** the write succeeded on the server, but your store learns about it only when the watch event arrives and is popped. **The only freshness an informer offers is "everything the server told me, in order".** The distance between that and the server's present is your watch latency plus your consumer's backlog. This is why a reconcile may be wrong once and must be right eventually, and why [lab 22's](22-expectations-or-over-create.md) over-creation is a real bug.

## Takeaway

> `HasSynced` means the initial list has been popped into the store. It is not about your handlers, and it is not about now.

## Write down

- [ ] The three-part answer from step 1.
- [ ] Where `SYNCED` fell in steps 3 and 4, and why they differ.
- [ ] One sentence: what a controller may assume the instant `WaitForCacheSync` returns.

??? question "Check yourself"
    A controller calls `WaitForCacheSync`, then lists from its lister and creates whatever is missing. What can go wrong in the first second, and what can't?

    ??? success "Answer"
        It can't miss an object that existed when the initial list was taken: those are all in the store. It can miss anything created since, including its own writes, so it may try to create something that already exists. Deterministic names turn that into a harmless `AlreadyExists`. [Lab 12](12-4c4-act-before-the-cache-is-synced.md) shows it.

## Clean up

Stop the probe. **Keep the 50 seed ConfigMaps.** [The drill](12-4c4-act-before-the-cache-is-synced.md) needs a populated namespace, because an empty one is the trivial case where the bug hides. Delete `fresh`:

```sh
kubectl -n academy-lab delete configmap fresh
```

The topology stays up.

??? info "Resource notes"
    50 small ConfigMaps. [Lab 12](12-4c4-act-before-the-cache-is-synced.md) deletes them.
