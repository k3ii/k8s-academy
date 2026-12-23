<a id="deltas-are-per-key"></a>
# One Pop, one key, several deltas

!!! abstract "At a glance"
    **You will build:** a ~70-line probe on [`forge`](../../strands/lab-topologies.md#build-guest) that wires a `Reflector` to a `DeltaFIFO` backed by an `Indexer`, with a deliberately slow consumer loop. Its log shows a single `Pop` returning **four deltas for one key**, because four writes landed while the loop was asleep.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. The probe runs on `forge` against the cluster's API, with the kubeconfig from [lab 3](03-sample-controller-against-a-real-cluster.md). It answers [module 4.2's](../../phases/04-controllers.md#m4-2) `delta_fifo.go` reading question.

    **Keep it running:** `~/probes/informer/` and the two ConfigMaps, for [lab 9](09-force-a-relist.md).

## Why this matters

This is the crux of `delta_fifo.go`, made visible. A plain FIFO of events would hand you four items. A `DeltaFIFO` hands you one item containing four. You wire the three pieces from your [drawing](01-draw-it-before-you-read-it.md) by hand rather than through a factory, because the factory is what hides them. [Lab 9](09-force-a-relist.md) reuses this probe to show what the `Indexer` behind it is for.

## Setup

### 1. Make the module and the namespace

```sh
mkdir -p ~/probes/informer && cd ~/probes/informer
go mod init probe && go get k8s.io/client-go@latest
kubectl create namespace academy-lab
```

:white_check_mark: **Expect:** a `go.mod`, then `namespace/academy-lab created`.

### 2. Write the probe

Build a clientset `cs` from `~/.kube/config` (`clientcmd.BuildConfigFromFlags`, then `kubernetes.NewForConfigOrDie`) and a `stop` channel. Then wire the pieces:

```go
idx  := cache.NewIndexer(cache.DeletionHandlingMetaNamespaceKeyFunc, cache.Indexers{})
fifo := cache.NewDeltaFIFOWithOptions(cache.DeltaFIFOOptions{
    KeyFunction:           cache.MetaNamespaceKeyFunc,
    KnownObjects:          idx,               // lab 9 needs this; note why below
    EmitDeltaTypeReplaced: true,
})
lw := cache.NewListWatchFromClient(cs.CoreV1().RESTClient(), "configmaps", "academy-lab", fields.Everything())
go cache.NewReflector(lw, &corev1.ConfigMap{}, fifo, 0).Run(stop)

for {
    _, _ = fifo.Pop(func(obj interface{}, isInInitialList bool) error {
        ds := obj.(cache.Deltas)
        fmt.Printf("POP  n=%d  key=%s  types=%v\n", len(ds), keyOf(ds.Newest().Object), typesOf(ds))
        for _, d := range ds { applyToIndexer(idx, d) }   // Deleted -> Delete, anything else -> Update
        return nil
    })
    time.Sleep(4 * time.Second)                            // the slow consumer, outside Pop
}
```

The three helpers are a few lines each:

- `keyOf` calls `cache.DeletionHandlingMetaNamespaceKeyFunc`.
- `typesOf` collects each delta's `Type`.
- `applyToIndexer` calls `idx.Delete(d.Object)` for `cache.Deleted`, and `idx.Update(d.Object)` for everything else.

`applyToIndexer` isn't optional. The `Indexer` is the "current objects" box in your drawing, and nothing else writes to it. A `DeltaFIFO` whose `KnownObjects` never learns about anything can't tell you what has disappeared, which is [lab 9](09-force-a-relist.md).

:white_check_mark: **Expect:** `go vet .` prints nothing.

**Why the sleep is outside `Pop`:** `DeltaFIFO` calls your process function **while holding its lock**. A sleep inside it would block the reflector from adding anything, so nothing could pile up. The sleep must come after `Pop` returns.

**Why `DeletionHandlingMetaNamespaceKeyFunc`:** in lab 9 a `Deleted` delta can carry a `cache.DeletedFinalStateUnknown` instead of a ConfigMap. Plain `MetaNamespaceKeyFunc` can't key that, so the indexer would refuse to delete it. Real informers build their indexer with the deletion-handling function for this reason.

## Steps

### 1. Start the probe and let the initial list drain

```sh
go build -o probe . && ./probe
```

:white_check_mark: **Expect:** one `POP n=1 key=academy-lab/kube-root-ca.crt types=[Replaced]`, then nothing.

**Why:** every namespace gets a `kube-root-ca.crt` ConfigMap, so the initial list isn't empty. It arrives through `Replace`, hence the type `Replaced`.

### 2. Write to one ConfigMap four times, then to another once

In another session, quickly:

```sh
kubectl -n academy-lab create configmap busy --from-literal=n=0
for i in 1 2 3 4; do kubectl -n academy-lab patch configmap busy --type=merge -p "{\"data\":{\"n\":\"$i\"}}"; done
kubectl -n academy-lab create configmap quiet --from-literal=n=0
```

:white_check_mark: **Expect:** in the probe's session:

- `POP n=1 key=academy-lab/busy types=[Added]`. The idle consumer wakes at once for the create.
- then **one** `POP` for `busy` with `n=4` (or 3, or 5, depending on where the sleep fell) and types `[Updated Updated Updated Updated]`;
- a separate `POP n=1` for `quiet`, typed `[Added]`.

**Why:** **deltas coalesce per key and never across keys.** That's what makes this a `DeltaFIFO` rather than a queue of events. The ordering guarantee is per object. Work for two objects is never merged, and never made to wait for each other beyond the single consumer.

## Takeaway

> A slow consumer gets one item per key, carrying every change since it last looked. Most controllers read only `Newest()`.

Two consequences, while they're in front of you:

- Your handler is called with a *list*, and most controllers look only at `Newest()`. Everything before it is history you're allowed to ignore. That's the same permission [lab 2](02-the-line-that-enqueues-a-key.md)'s key-not-object design gives you one layer up: the same idea, implemented twice.
- If the consumer keeps up, `n` is 1 every time and the structure looks pointless. It earns its keep exactly when the consumer is slow, which in a real controller means *when the cluster is busiest*.

## Write down

- [ ] The `POP` excerpt.
- [ ] One sentence on what a plain FIFO of events would have delivered instead, and what that would cost under load.

## Clean up

Stop the probe with `Ctrl-C`. **Keep `~/probes/informer/` and the two ConfigMaps**; [the next lab](09-force-a-relist.md) restarts this same probe against them. The topology stays.

??? info "Resource notes"
    One small Go process on `forge` and two ConfigMaps. Nothing measurable.
