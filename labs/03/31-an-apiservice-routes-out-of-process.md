<a id="an-apiservice-routes-out-of-process"></a>
# A URL path served by a process that is not the apiserver

!!! abstract "At a glance"
    **You will build:** an `APIService` that registers a group your own Pod serves, with `kubectl get` against it working. You'll also write a comparison of the three ways `academy.k3ii.dev` and your aggregated group differ. None of the three is visible to the client.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [lab 30](30-how-a-crd-gets-its-storage.md), with the conversion webhook from [lab 28](28-the-conversion-webhook.md) running. [The serving certificate from lab 17](17-a-ca-and-a-serving-cert-by-hand.md) is the same trust problem: the aggregator trusts an extension apiserver through its own `caBundle` field.

## Why this matters

A CRD adds a resource *inside* the apiserver. An `APIService` sends a whole URL path to *another process*. To a client the two look identical. They differ in who stores the objects, whose outage a failure is, and what happens to cluster-wide discovery when it breaks. [Lab 30](30-how-a-crd-gets-its-storage.md) showed the CRD side. This is the other side.

## Steps

### 1. Serve a minimal API from a fourth route

Don't build a new binary. Add a route to the conversion webhook's binary and serve a minimal API surface. The aggregation contract is small enough to meet by hand:

- `GET /apis/toy.k3ii.dev/v1` returns an `APIResourceList` naming one resource: `pings`, kind `Ping`, `namespaced: false`, verbs `get` and `list`.
- `GET /apis/toy.k3ii.dev/v1/pings` returns a `PingList` with two hard-coded items.
- `GET /apis/toy.k3ii.dev/v1/pings/{name}` returns one of them.

Hard-coded is the right answer here. The subject is routing, not storage, and a fake backend makes it unambiguous which process answered.

:white_check_mark: **Expect:** the rebuilt Deployment rolls out, and conversion still works.

**Why:** `namespaced: false` matters. Without it, clients build namespaced URLs (`/namespaces/<ns>/pings`), which your routes don't serve.

### 2. Register it

```sh
kubectl apply -f - <<'YAML'
apiVersion: apiregistration.k8s.io/v1
kind: APIService
metadata:
  name: v1.toy.k3ii.dev
  annotations:
    cert-manager.io/inject-ca-from: academy-build/academy-converter
spec:
  group: toy.k3ii.dev
  version: v1
  groupPriorityMinimum: 1000
  versionPriority: 15
  service: {name: academy-converter, namespace: academy-build, port: 443}
YAML
kubectl get apiservice v1.toy.k3ii.dev -o jsonpath='{.spec.caBundle}' | head -c 40; echo
```

Use the name of the `Certificate` you issued for the converter in lab 28. If you'd rather not use the annotation, set `spec.caBundle` yourself, from the `ca.crt` in the same `cert-manager` Secret. It must be real base64: a placeholder string fails to decode and the apply is rejected.

:white_check_mark: **Expect:** a non-empty `caBundle`. Check this, don't assume it. `APIService` is a different kind from the one you annotated in [lab 22](22-the-mutating-webhook-cert-manager-signs.md).

### 3. Watch it be accepted, then *believed*

```sh
kubectl get apiservice v1.toy.k3ii.dev -o jsonpath='{.status.conditions}' | jq
kubectl api-resources --api-group=toy.k3ii.dev
kubectl get pings
kubectl get --raw /apis/toy.k3ii.dev/v1/pings | jq
kubectl -n academy-build logs deploy/academy-converter | grep toy.k3ii.dev
```

:white_check_mark: **Expect:** `Available` is `True`. `kubectl get pings` lists your two items, and your Pod's log shows the requests, arriving from the apiserver, not from your workstation.

**Why:** the client can't tell the request left the apiserver. The aggregator proxied it.

### 4. Break the availability check

Don't touch your code. Scale the Deployment to zero:

```sh
kubectl -n academy-build scale deploy/academy-converter --replicas=0
kubectl get apiservice v1.toy.k3ii.dev
kubectl api-resources; echo "exit=$?"
```

Read the whole `api-resources` output, not only the part about your group.

:white_check_mark: **Expect:** the `APIService` goes `False`, with a reason such as `MissingEndpoints`. `kubectl api-resources` still prints the other groups, but adds an error naming your group, such as `unable to retrieve the complete list of server APIs: toy.k3ii.dev/v1: stale GroupVersion discovery`, and exits non-zero.

**Why:** this is the exercise. Anything that enumerates resources degrades with it: `kubectl get all`, a controller building a RESTMapper, `helm`. **One broken extension API is a cluster-wide discovery fault.** Note which `APIService` the aggregator reports as unavailable, and compare it with which requests actually fail. The conversion webhook is down too, so any Widget read that needs conversion would fail as well.

### 5. Scale back up and time the recovery

```sh
kubectl -n academy-build scale deploy/academy-converter --replicas=1
kubectl get apiservice v1.toy.k3ii.dev -w
```

:white_check_mark: **Expect:** recovery isn't instant. Measure the interval rather than guessing. `status.conditions` lags behind the point where requests actually work again.

## Takeaway

> An `APIService` puts another process on the request path. The client can't see it, but a single unavailable one breaks discovery for everyone.

## Write down

- [ ] The three differences: **who stores the objects**, **who is on the request path** (so whose outage it is), and **what a client's discovery does when it breaks**. A CRD can't produce step 4's failure. That's the trade.
- [ ] The exact `kubectl api-resources` failure output from step 4.
- [ ] The recovery interval you measured.

## Clean up

```sh
kubectl delete apiservice v1.toy.k3ii.dev
```

Delete the `APIService` **first**, then anything else. Deleting the Deployment while the `APIService` still points at it leaves discovery broken until you notice. **Keep the CRD and the webhooks.** The topology stays up. [The drill in lab 32](32-3c2-garbage-from-the-conversion-webhook.md) is next.

??? info "Resource notes"
    No new Pod: four routes on an existing Deployment. This is deliberate. A real extension apiserver is a substantial process, and [the phase's memory ceiling](../../strands/lab-topologies.md#ceiling) has no room for one beside three webhooks and `cert-manager`.

    **What faking it skips:** `k8s.io/apiserver`'s delegated authentication and authorization wiring, which is where a real extension apiserver spends its complexity. Count that as skipped, not covered. It's the honest cost of this substitution.
