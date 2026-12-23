<a id="endpointslice-drains"></a>
# Watch a readiness probe reach all the way to an endpoint list

!!! abstract "At a glance"
    **You will learn:** flip one readiness endpoint, and within seconds that pod's address leaves the Service's EndpointSlice. No configuration changes. You'll be able to name every hop between the probe and the endpoint list.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up, with `deploy/web` behind the ClusterIP Service `web`. You reuse [the readiness switch from lab 9](09-probes-three-kinds.md). Don't rebuild it.

## Why this matters

A Service's endpoint list is not configured. It follows pod readiness. Tracing that path hop by hop shows who acts at each step. It also shows the race between endpoint removal and container shutdown. That race is why `preStop` hooks exist, and why a rolling update can drop requests even with perfect probes. [Lab 17](17-break-the-endpoints.md) builds on this.

## Steps

### 1. Scale up and start two watches

```sh
kubectl scale deploy/web --replicas=4
```

Run these side by side:

```sh
kubectl get pods -o wide -w
kubectl get endpointslices -l kubernetes.io/service-name=web -o yaml -w
```

:white_check_mark: **Expect:** four pods, and four addresses in the slice.

### 2. Fail readiness on one pod, and time it

Fail readiness on exactly one pod. Time the gap between the probe failure (which you see in `describe`) and the address leaving the slice.

:white_check_mark: **Expect:** the address is removed within a few seconds of the probe's `failureThreshold` being met.

**Why:** the **endpointslice controller** drives the removal, by watching pod status. Nothing you set on the Service drives it.

### 3. Find where the address went

The address doesn't vanish. It moves. Read the slice while the pod is unready:

```sh
kubectl get endpointslices -l kubernetes.io/service-name=web \
  -o jsonpath='{range .items[*].endpoints[*]}{.addresses[0]}{"\t"}{.conditions}{"\n"}{end}'
```

:white_check_mark: **Expect:** three condition booleans, not one.

Say what each one is for, and which one `kube-proxy` reads.

### 4. Restore readiness, then scale to 8

Restore readiness, and watch the address come back. Then scale up and count the slices:

```sh
kubectl scale deploy/web --replicas=8
kubectl get endpointslices -l kubernetes.io/service-name=web
```

:white_check_mark: **Expect:** the address returns to the slice.

**Why:** a slice has a size limit. Crossing it is the whole reason EndpointSlice replaced Endpoints.

### 5. Compare with the legacy object

```sh
kubectl get endpoints web -o yaml
```

:white_check_mark: **Expect:** the same information, in one object, with no cap.

### 6. Delete a pod instead of failing it

Add a `preStop` sleep of 20 seconds to the container, so the window is wide enough to see. Then delete a pod, and watch the order: does the address leave the slice before the container dies, or after?

:white_check_mark: **Expect:** the removal starts *before* the container stops, and the gap is not zero.

**Why:** this race between endpoint removal and connection draining is why `preStop` hooks exist.

## Takeaway

> The probe fails, the kubelet writes `Ready=False` into the pod's status, the endpointslice controller re-lists the pods that match the selector, the slice is updated, and `kube-proxy` on every node reprograms.

## Write down

- [ ] One paragraph that traces readiness to endpoint, naming each hop and its actor. [The checklist](../../phases/01-operate-shallow.md#checklist) asks for exactly this paragraph.

## Clean up

```sh
kubectl scale deploy/web --replicas=3
```

Restore readiness. The topology stays up.
