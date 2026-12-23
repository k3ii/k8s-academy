<a id="overflow-the-ring"></a>
# `too old resource version`, produced on demand

!!! abstract "At a glance"
    **You will learn:** you can make the apiserver return `410 Gone: too old resource version` at will, and predict roughly how much write traffic it takes from `watch_cache.go`'s constants. A *slow* watcher is ended by a different mechanism in the same package, with a different symptom.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [lab 32](32-3c2-garbage-from-the-conversion-webhook.md), with none of module 3.4's apparatus running. You need your Kubernetes clone on [`forge`](../../strands/lab-topologies.md#build-guest).

## Why this matters

`too old resource version` is the same phrase as [Phase 2's `ErrCompacted`](../../phases/02-etcd.md#m2-2), produced at a higher layer. This lab produces the upper one, on purpose. [Lab 34](34-the-same-failure-two-layers.md) then tells the two apart. You'll also see why every real informer re-lists, instead of trusting a watch that closed.

## Setup

### 1. Read the ring before you type

In your clone, open `staging/src/k8s.io/apiserver/pkg/storage/cacher/watch_cache.go` and find:

- The fields that make it a ring: the two indices, and the slice they index into.
- The capacity bounds, as named constants. Is capacity fixed when the cache is built, or resized at runtime, in **your** checked-out sha? This has changed over time, so don't take a blog's word for it.
- The method that decides an event is no longer available, and the exact string it produces.
- How `eventFreshDuration` takes part, if it exists in your tree.

:white_check_mark: **Expect:** a capacity, written down **as a number**, before you try to overflow it. The prediction is the exercise. The 410 only confirms it.

## Steps

### 1. Record a resource version to come back to

```sh
kubectl create ns ring
RV=$(kubectl get --raw /api/v1/namespaces/ring/configmaps | jq -r .metadata.resourceVersion)
echo $RV
```

:white_check_mark: **Expect:** a number.

:warning: **If `RV` is empty,** you used `kubectl get cm -o jsonpath='{.metadata.resourceVersion}'`. `kubectl get` wraps the items in a list it builds itself, with no resource version. Read the list straight from the API, as above.

### 2. Churn configmaps in another namespace

Predict first: can churn in `churn` evict events for `ring`? Then run it:

```sh
kubectl create ns churn
for i in $(seq 1 3000); do
  kubectl create cm c$i -n churn --from-literal=k=v >/dev/null
  kubectl delete cm c$i -n churn >/dev/null
done
kubectl get --raw /metrics | grep -E 'watch_cache_capacity\{.*configmaps'
```

:white_check_mark: **Expect:** 6000 events for configmaps. The capacity metric shows what the cache settled at.

**Why:** there's one cacher per **resource**, not per namespace. Churn in `churn` pushes `ring`'s history out of the same ring. If the capacity moved while you were churning, you've found the dynamic resizing. Go back and re-read how it grows and shrinks.

### 3. Ask for the old resource version

```sh
kubectl get --raw "/api/v1/namespaces/ring/configmaps?watch=true&resourceVersion=$RV"
```

:white_check_mark: **Expect:** a single watch event of `"type":"ERROR"`, carrying a `Status` with `code: 410`, `reason: Expired` and the message `too old resource version: <RV> (<N>)`. Then the stream ends.

**Why:** the two numbers are the whole diagnosis. The first is how far back you asked from. The second is one less than the oldest event the cache still holds. The 410 travels *inside* the watch stream, as an event, so the HTTP response itself is a `200`. A client that only checks HTTP status codes never sees it.

### 4. Stall a watcher

Start a watch and *don't read from it*:

```sh
kubectl get --raw "/api/v1/configmaps?watch=true" | (sleep 300; cat)
```

While it's stalled, run step 2's loop again in another terminal. Then check:

```sh
kubectl get --raw /metrics | grep -E 'apiserver_terminated_watchers_total'
```

:white_check_mark: **Expect:** no 410. `apiserver_terminated_watchers_total{resource="configmaps"}` goes up, and when the `sleep` ends, `cat` prints what was buffered and the stream ends **with no error event**.

**Why:** the watcher is **forgotten**. The apiserver closes the stream with no error object at all. To a client that looks the same as a network drop, which is why every real informer re-lists, instead of trusting a closed stream. This defends the *apiserver*, not the client: an unread watch can't be allowed to pin memory.

:warning: **If the counter doesn't move,** buffers between the apiserver and the `sleep` (the HTTP/2 stream window, TCP and the pipe) may have absorbed all the events. Run the loop again, or make the configmaps bigger with `--from-literal=k=$(head -c 4000 /dev/zero | tr '\0' x)`.

### 5. Find both behaviours in the code

Step 3's is in `watch_cache.go`. Step 4's is in `cache_watcher.go`: find the non-blocking send, and what happens when the channel is full.

```sh
ssh zain@10.10.10.130 'sudo crictl logs $(sudo crictl ps -q --name kube-apiserver) 2>&1 | grep -i "too old\|unresponsiveness" | tail -20'
```

:white_check_mark: **Expect:** the `file:line` for the eviction string and for the non-blocking send. The log may show nothing for step 4: the "Forcing ... watcher close due to unresponsiveness" line is logged at verbosity 1, and a kubeadm apiserver runs at 0. The metric is the reliable evidence.

## Takeaway

> The watch cache is a ring, one per resource. Fall off its end and you get a 410 that names itself. Stop reading and you're dropped silently.

## Write down

- [ ] The predicted capacity, and the observed one.
- [ ] The `file:line` for the eviction string.
- [ ] The `file:line` for the non-blocking send.
- [ ] One sentence contrasting the two failure signatures: one names itself, one is silent.

??? question "Check yourself"
    What are the capacity bounds in 1.35, and what makes the cache grow?

    ??? success "Answer"
        `defaultLowerBoundCapacity` is 100 and `defaultUpperBoundCapacity` is `100 * 1024`. The cache starts small. It doubles when it's full and its oldest event is younger than `eventFreshDuration` (75 seconds by default), and halves when even its most recent quarter of events started longer ago than that. So the capacity you see depends on how fast you write.

## Clean up

```sh
kubectl delete ns ring churn
```

The topology stays up. [Lab 34](34-the-same-failure-two-layers.md) is next and reuses this cluster.
