<a id="force-a-relist"></a>
# The delete you never saw, delivered anyway

!!! abstract "At a glance"
    **You will learn:** when a watch breaks and the reflector re-lists, `Replace` does something a plain re-send of the list can't. It compares the list with what the store already holds and **synthesises a `Deleted` delta for every object that's no longer there**, carrying a `DeletedFinalStateUnknown` instead of an object. You'll construct the situation, predict the delta, and read the tombstone.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [lab 8's probe](08-deltas-are-per-key.md), with its `KnownObjects` indexer, and the `busy` and `quiet` ConfigMaps. The apiserver you stop is the static pod on `.130`.

    **Keep it running:** the probe and `busy`, for [lab 10](10-the-410-under-your-own-informer.md).

## Why this matters

A controller that only reacts to watch events would miss any delete that happened while its watch was down. The `KnownObjects` indexer exists so the re-list can notice. You make the miss happen on purpose instead of waiting for it. The interruption is [P3's 3.C4 move](../../phases/03-api-machinery.md#m3-5), reused from the client's side rather than the server's. [Lab 10](10-the-410-under-your-own-informer.md) then looks at the error chain under the same reflector.

## Setup

### 1. Prepare the escape hatch

The apiserver is a static pod, so the kubelet restarts it as soon as its manifest is back. Move the file, never delete it:

```sh
ssh zain@10.10.10.130 'sudo mkdir -p /root/parked'
```

:white_check_mark: **Expect:** no output.

### 2. Start the probe and find its PID

In the first session, start lab 8's probe and let the initial list land:

```sh
cd ~/probes/informer && go build -o probe . && ./probe
```

In the second session:

```sh
PID=$(pgrep -x probe); echo $PID
```

:white_check_mark: **Expect:** `Replaced` pops for `busy`, `quiet` and `kube-root-ca.crt`, and one PID in the second session.

**Why:** run the built binary rather than `go run .`. `go run` starts the probe as a child process, so stopping the PID you'd see would freeze the wrong process.

## Steps

### 1. Freeze the probe

Freeze it so it can't reconnect while you work:

```sh
kill -STOP $PID
```

:white_check_mark: **Expect:** the first session goes quiet, and `ps -o stat= -p $PID` shows a state starting with `T` (stopped).

### 2. Stop the apiserver and bring it back

Wait long enough for the connection to be truly dead:

```sh
ssh zain@10.10.10.130 'sudo mv /etc/kubernetes/manifests/kube-apiserver.yaml /root/parked/'
sleep 20
ssh zain@10.10.10.130 'sudo mv /root/parked/kube-apiserver.yaml /etc/kubernetes/manifests/'
until kubectl get --raw /readyz; do sleep 2; done
```

:white_check_mark: **Expect:** connection errors from `kubectl` for a while, then `ok`.

### 3. Delete `quiet` while the probe is still frozen

This is the whole construction: a change the probe's watch can never deliver, because there is no watch.

```sh
kubectl -n academy-lab delete configmap quiet
```

:white_check_mark: **Expect:** `configmap "quiet" deleted`.

### 4. Thaw the probe

```sh
kill -CONT $PID
```

:white_check_mark: **Expect:** in the first session:

- one `POP` per object still present (`busy`, `kube-root-ca.crt`), typed `Replaced`;
- **one `POP` for `academy-lab/quiet` typed `[Deleted]`**, which your probe never watched happen.

**Why:** the probe's watch connection died with the old apiserver. The reflector tries to watch again from its last `resourceVersion`. The new apiserver's watch cache starts after that version, so it refuses with "too old resource version", the reflector re-lists, and `Replace` runs.

The `Deleted` delta's object isn't a `ConfigMap`. It's a `cache.DeletedFinalStateUnknown` holding the key and the last version the store had. A handler that type-asserts straight to `*corev1.ConfigMap` panics here. This is where many hand-written controllers crash in production: they run for weeks, then fall over during an apiserver restart.

### 5. Run it again with `EmitDeltaTypeReplaced: false`

`false` is the compatibility default. Stop the probe, set the flag to `false`, recreate `quiet`, and repeat Setup step 2 and Steps 1–4:

```sh
kubectl -n academy-lab create configmap quiet --from-literal=n=0
```

:white_check_mark: **Expect:** the same pops, but the deltas for objects still present are typed `Sync` instead of `Replaced`. `quiet` still arrives as a `Deleted` tombstone.

**Why:** **the flag changes nothing about the behaviour, and everything about your ability to tell a re-list from a periodic resync.** Those are two very different reasons for your handler to be called. With the flag off they look the same, for backwards compatibility.

## Takeaway

> A re-list delivers the deletes you missed as `DeletedFinalStateUnknown` tombstones. Every delete handler must expect one.

## Write down

- [ ] The two `POP` excerpts side by side.
- [ ] The tombstone's contents: its key and the object inside.
- [ ] The three-line type switch a handler needs to survive it.

??? question "Check yourself"
    Why does `Replace` need `KnownObjects` to produce the `Deleted` delta for `quiet`?

    ??? success "Answer"
        The new list doesn't mention `quiet` at all. The only way to know it's gone is to compare the list with what the client already holds. `Replace` walks `KnownObjects.ListKeys()` and emits a tombstone for each key missing from the list. Without a store that tracks current objects, there is nothing to compare against.

## Clean up

Confirm the manifest is back and the cluster answers:

```sh
ssh zain@10.10.10.130 'sudo ls /etc/kubernetes/manifests/kube-apiserver.yaml'
kubectl get nodes
```

Leave the probe and `busy` in place; [the next lab](10-the-410-under-your-own-informer.md) uses both. The topology stays.

??? info "Resource notes"
    Nothing new. The apiserver is out for about 20 seconds, on a two-node cluster with nothing depending on it.
