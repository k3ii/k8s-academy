<a id="eleven-kilobytes-of-endpointslice"></a>
# Predict `Ready`, `Serving` and `Terminating` for five pod states, from the comments alone

!!! abstract "At a glance"
    **You will learn:** you can fill in a fifteen-cell table of `EndpointConditions` for five pod states **before touching the cluster**, using only the field comments in `discovery/v1/types.go`, and the cluster agrees with every cell. The cell easiest to get wrong is `ready` on a terminating pod that still serves traffic, and the comment on `Ready` tells you the answer.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), up since [lab 2](02-the-kernel-both-sides-must-share.md). Read on `forge`, in the phase's Kubernetes clone.

## Why this matters

This is [Area 5's entry point](../../strands/source-reading.md#area-5-networking), and the data structure [P6's capstone trace](../../phases/06-kubelet-node.md#capstone) passed through without reading. Every lab in [module 7.3](../../phases/07-networking.md#m7-3) consumes it. Three booleans exist because a load balancer that drains connections needs to know two things at once: the endpoint still answers, and it should get no new work.

## Steps

### 1. Read the type

```sh
ssh zain@10.10.10.125
cd ~/src/kubernetes && git log -1 --format='%H %s'
$EDITOR staging/src/k8s.io/api/discovery/v1/types.go
```

About 11 KB. Read it linearly, once. Come out with four answers, each a comment and not an inference:

- What `Ready` is defined to be **for a terminating endpoint**.
- What `Serving` adds that `Ready` doesn't have.
- What `Terminating` is derived from.
- Why `addressType` is on the *slice* and not on each `Endpoint`.

:white_check_mark: **Expect:**

- `ready`: "should be marked ready if it is serving and not terminating", unless the Service sets `publishNotReadyAddresses`.
- `serving`: for pod-backed endpoints, the pod's `Ready` condition, regardless of termination.
- `terminating`: the comment says only "this endpoint is terminating", with `nil` meaning `false`. For pods, the controller sets it from the deletion timestamp.
- `addressType`: all addresses in one slice must be the same type.

### 2. Write the prediction

Fill in the whole table before the next command runs:

| Pod state | `ready` | `serving` | `terminating` | in the slice at all? |
|---|---|---|---|---|
| just scheduled, readiness probe not yet passing | | | | |
| running, readiness passing | | | | |
| `kubectl delete` issued, still passing readiness, inside its grace period | | | | |
| in its grace period and now failing readiness | | | | |
| container gone, pod object deleted | | | | |

:white_check_mark: **Expect:** fifteen filled cells and a "yes/no" column, written down before you start step 3.

### 3. Deploy a pod you can drive through the states

A 90-second `preStop` holds the pod in state 3. When it ends, the kubelet sends SIGTERM. `agnhost netexec` then fails `/readyz` with `503` but keeps running for 20 more seconds (`--delay-shutdown`), which is state 4:

```sh
kubectl create ns esl
kubectl -n esl apply -f - <<'YAML'
apiVersion: apps/v1
kind: Deployment
metadata: {name: web, namespace: esl}
spec:
  replicas: 2
  selector: {matchLabels: {app: web}}
  template:
    metadata: {labels: {app: web}}
    spec:
      terminationGracePeriodSeconds: 120
      containers:
      - name: web
        image: registry.k8s.io/e2e-test-images/agnhost:2.47
        args: ["netexec", "--http-port=8080", "--delay-shutdown=20"]
        readinessProbe:
          httpGet: {path: /readyz, port: 8080}
          periodSeconds: 2
        lifecycle:
          preStop: {exec: {command: ["sleep", "90"]}}
YAML
kubectl -n esl expose deployment web --port=8080
kubectl -n esl get pods -o wide
```

:white_check_mark: **Expect:** two pods `Running` and `1/1` ready within a few seconds.

**Why:** the grace period (120 s) covers the `preStop` (90 s) plus the shutdown delay (20 s), so the kubelet never has to kill the pod early.

### 4. Watch the slice

In one terminal:

```sh
kubectl -n esl get endpointslice -w -o json | jq -c '{name:.metadata.name, at:.metadata.resourceVersion, e:[(.endpoints // [])[]|{ip:.addresses[0], c:.conditions}]}'
```

:white_check_mark: **Expect:** one line per slice change, with two endpoints, each `ready`, `serving` and not `terminating`. Leave it running.

### 5. Delete one pod and wait through the states

In another terminal:

```sh
kubectl -n esl delete pod <one pod> --wait=false     # state 3 begins
```

Then watch the first terminal for about two minutes.

:white_check_mark: **Expect:**

- **State 3**, for about 90 s: the deleted pod's endpoint shows `terminating: true` and `serving: true`, with `ready: false`.
- **State 4**, when the `preStop` ends: `serving` flips to `false` within about three probe periods (the default `failureThreshold` is 3), with `terminating` still `true`.
- **State 5**, about 20 s later: the endpoint leaves the slice.
- **State 1**, meanwhile: the Deployment's replacement pod appears **in the slice** with `ready: false` before its probe passes. It is not left out.

**Why:** one boolean can't say "still answering, but send no new work". And an endpoint's absence and its un-readiness are different facts; the API keeps them apart.

## Verify from outside

The same conditions, seen through the older `v1.Endpoints` API. Run it while a pod is in state 3: during step 5, or delete the second pod now and run it within 90 seconds.

```sh
kubectl -n esl get endpoints web -o wide
```

:white_check_mark: **Expect:**

- A warning: `v1 Endpoints is deprecated in v1.33+; use discovery.k8s.io/v1 EndpointSlice`.
- The terminating pod is gone from `Endpoints` altogether.

**Why:** `Endpoints` has only `subsets[].addresses` and `subsets[].notReadyAddresses`. It can say ready or not ready, and has no way to say "terminating but still serving". That gap is one reason for [lab 6](06-the-api-that-is-being-deleted.md).

## Takeaway

> `ready` is `serving` and not `terminating`. A terminating pod that still answers is `serving: true, ready: false`, so a load balancer can drain it.

## Write down

- [ ] The prediction table with the observed column beside it, each cell marked right or wrong.
- [ ] The `file:line` of the `Ready` comment that decides row 3.
- [ ] One sentence for each cell you got wrong.

## Clean up

```sh
kubectl delete ns esl --wait=true
```

**The topology stays.** [Lab 5](05-make-the-packing-visible.md) changes a control-plane flag on it.

??? info "Resource notes"
    Two `agnhost` pods, about 30 MiB. No change to the phase's 6.5GB.
