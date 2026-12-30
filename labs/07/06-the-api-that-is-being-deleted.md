<a id="the-api-that-is-being-deleted"></a>
# Point a Service at an address outside the cluster, twice: the deprecated way and the way that replaces it

!!! abstract "At a glance"
    **You will build:** the same result through `v1.Endpoints` and through `discovery/v1.EndpointSlice`, with the `endpointslice.kubernetes.io/managed-by` label recorded for every object involved, and a two-line statement of what KEP-4974 changes and what it changes in your notes.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [lab 4](04-eleven-kilobytes-of-endpointslice.md).

## Why this matters

Hand-writing an `Endpoints` object for a selectorless Service is the one place `Endpoints` is still routinely taught, so it is the one place its deprecation costs you something. KEP-4974 deprecated `v1.Endpoints` in 1.33: every read or write now returns a warning. The API itself stays, because Kubernetes' API guarantees don't allow removing it. What the KEP moves toward is clusters that run with the two controllers behind it switched off.

## Steps

### 1. Read KEP-4974

Answer two questions from it: which controllers does it want clusters to be able to run without, and what happens to an `Endpoints` object a client writes when they are off?

:white_check_mark: **Expect:**

- The Endpoints controller and the EndpointSlice mirroring controller. Disabling them with kube-controller-manager's `--controllers` flag becomes a supported, conforming setup. Deleting the API, or the controllers' code, is a non-goal.
- Nothing mirrors it. kube-proxy only reads EndpointSlices, so a hand-written `Endpoints` object carries no traffic.

### 2. The old way: a selectorless Service and your own `Endpoints`

The target is the control-plane node's own SSH port, so reachability is checkable and needs nothing installed:

```sh
kubectl create ns mirror
kubectl -n mirror apply -f - <<'YAML'
apiVersion: v1
kind: Service
metadata: {name: outside, namespace: mirror}
spec:
  ports: [{name: ssh, port: 22, targetPort: 22, protocol: TCP}]
---
apiVersion: v1
kind: Endpoints
metadata: {name: outside, namespace: mirror}
subsets:
- addresses: [{ip: 10.10.10.130}]
  ports: [{name: ssh, port: 22, protocol: TCP}]
YAML
kubectl -n mirror get endpointslice -o json | jq -c '.items[]|{n:.metadata.name, mgr:.metadata.labels."endpointslice.kubernetes.io/managed-by", e:[.endpoints[].addresses[0]]}'
```

:white_check_mark: **Expect:**

- A `Warning: v1 Endpoints is deprecated in v1.33+; use discovery.k8s.io/v1 EndpointSlice` from the apply.
- One slice you didn't write, carrying `managed-by: endpointslicemirroring-controller.k8s.io` and the address `10.10.10.130`.

### 3. Check that it carries traffic

Both versions must actually carry traffic, or the comparison is about YAML, not networking:

```sh
kubectl -n mirror run t --rm -it --restart=Never --image=busybox:1.37 -- \
  sh -c 'nc -z -w3 outside 22 && echo REACHED'
```

:white_check_mark: **Expect:** `REACHED`.

### 4. The new way: delete the `Endpoints` and write the slice yourself

```sh
kubectl -n mirror delete endpoints outside
kubectl -n mirror apply -f - <<'YAML'
apiVersion: discovery.k8s.io/v1
kind: EndpointSlice
metadata:
  name: outside-manual
  namespace: mirror
  labels: {kubernetes.io/service-name: outside}
addressType: IPv4
ports: [{name: ssh, port: 22, protocol: TCP}]
endpoints:
- addresses: ["10.10.10.130"]
  conditions: {ready: true}
YAML
kubectl -n mirror get endpointslice -o json | jq -c '.items[]|{n:.metadata.name, mgr:.metadata.labels."endpointslice.kubernetes.io/managed-by"}'
```

:white_check_mark: **Expect:** the mirrored slice is gone. Only `outside-manual` is left, with **no `managed-by` label at all** (`mgr: null`).

### 5. Check traffic again, and read a third value

Run step 3's command again. Then read the label on a Service *with* a selector, such as cluster DNS:

```sh
kubectl -n kube-system get endpointslice -l kubernetes.io/service-name=kube-dns -o json | jq -r '.items[].metadata.labels."endpointslice.kubernetes.io/managed-by"'
```

:white_check_mark: **Expect:**

- `REACHED`, exactly as before.
- For `kube-dns`, `endpointslice-controller.k8s.io`: a third case, from a different controller.

**Why:** the mirroring path has one thing the direct path doesn't: it is why a runbook from Kubernetes 1.0 still works. That is the honest reason a deprecation with no functional gap still takes a KEP and several releases.

## Takeaway

> `managed-by` is how writers of EndpointSlices stay out of each other's way. Each controller only touches slices that carry its own value; consumers like kube-proxy read them all, whoever wrote them.

[Lab 14](14-the-model-files-before-the-machine.md) reads kube-proxy's side of this, and Cilium replaces kube-proxy at [lab 31](31-kube-proxy-replaced-by-map-lookups.md).

## Write down

- [ ] The two controller `managed-by` values, which controller writes each, and the third case: a slice with no label, written by you.
- [ ] One line: what in your [lab 4](04-eleven-kilobytes-of-endpointslice.md) notes stops working on a cluster that has turned the Endpoints controller off (the `kubectl get endpoints` check finds nothing).

## Clean up

```sh
kubectl delete ns mirror --wait=true
```

**The topology stays.** The CNI plugin work starts at [lab 7](07-what-replaces-stage-1.md), on `forge` first.

??? info "Resource notes"
    One short-lived `busybox` pod. Nothing else.
