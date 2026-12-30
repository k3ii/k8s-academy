<a id="the-model-files-before-the-machine"></a>
# kube-proxy's model in six small files, and the one key both maps are keyed on

!!! abstract "At a glance"
    **You will build:** a six-row table. Each row is a backend-agnostic file in `pkg/proxy/`, the question it answers, and the type or function that answers it, with `file:line`. Plus one sentence naming **the map key every backend, Cilium included, has to agree on**. That key is why a service port, not a Service, is the unit of work.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued and idle. You need [lab 4](04-eleven-kilobytes-of-endpointslice.md) for the API type these files consume. This is reading on `forge`, with two short cluster checks at the end.

## Why this matters

**Read these before either `proxier.go`.** [Area 5 says so](../../strands/source-reading.md#area-5-networking) in as many words: it is the correct on-ramp and it is routinely skipped. The two backend files are about 66 KB each of rule generation. Enter them without the model and every identifier is new at once. [Labs 16](16-a-clusterip-followed-to-its-kube-sep.md) and [17](17-the-same-service-as-a-verdict-map.md) read them with this model in hand.

## Steps

### 1. Read the six files, in this order

On `forge`, in the phase's clone:

| File | The question it answers |
|---|---|
| `pkg/proxy/serviceport.go` | What is the unit of work? Not a Service: find the type, and what its name is made of. The name type itself, `ServicePortName`, is in `pkg/proxy/types.go`. |
| `pkg/proxy/endpoint.go` | What does a backend need to know about one endpoint, beyond its address? Three of the fields are about *topology* and three about *readiness*. |
| `pkg/proxy/servicechangetracker.go` | Where does a Service watch event go between arriving and being programmed? |
| `pkg/proxy/endpointschangetracker.go` | The same question for endpoints. **This is the hop [P6's trace](../../phases/06-kubelet-node.md#capstone) could only watch.** Find the method a backend calls to take delivery of accumulated changes. |
| `pkg/proxy/endpointslicecache.go` | Why is there a cache in front of the tracker, when the informer is already a cache? The answer is about *slices* versus *endpoints*. |
| `pkg/proxy/topology.go` | Which endpoints does a node actually use, out of all the ready ones? |

:white_check_mark: **Expect:**

- the unit of work is a **service port**, keyed by namespace, Service name, **port name** and protocol;
- topology fields `isLocal`, `zoneHints`, `nodeHints`, and readiness fields `ready`, `serving`, `terminating`;
- `endpointslicecache.go` exists because **a backend needs the union of a Service's slices, and the informer delivers one slice at a time**.

**Why:** the key explains something you have probably seen without explaining it. A Service with two ports produces two independent sets of rules, can be half-broken, and appears twice in every metric kube-proxy exports. And with [lab 5's](05-make-the-packing-visible.md) limit of five still in place, a thirteen-endpoint Service arrives as three unrelated watch events. Something has to hold two of them while the third is processed.

### 2. Predict before you ask the cluster

A Service has six ready endpoints: four on the control-plane node, two on the worker. Predict the endpoint set a kube-proxy **on the worker** programs, for each configuration:

| Configuration | endpoints programmed on the worker | why |
|---|---|---|
| defaults | | |
| `internalTrafficPolicy: Local` | | |
| `externalTrafficPolicy: Local`, traffic arriving on the worker's NodePort | | |
| `externalTrafficPolicy: Local`, traffic arriving on the **control plane's** NodePort | | |
| `trafficDistribution: PreferClose`, no zone labels on either node | | |

:white_check_mark: **Expect:** a filled table, each row citing `topology.go`.

**Why:** think hardest about the last row. A hint that can't be evaluated is not the same as a hint that evaluates to nothing, and `topology.go` decides which one this is.

## Verify from outside

Check only the last row; [lab 16](16-a-clusterip-followed-to-its-kube-sep.md) and [lab 21](21-an-address-claimed-by-arp.md) score the rest. `mynet` has no Service yet, so give `web` one that asks for `PreferClose`:

```sh
kubectl -n mynet expose deployment web --port=80 --target-port=8080
kubectl -n mynet patch svc web -p '{"spec":{"trafficDistribution":"PreferClose"}}'
kubectl get nodes -o custom-columns='NAME:.metadata.name,ZONE:.metadata.labels.topology\.kubernetes\.io/zone'
kubectl -n mynet get endpointslice -o jsonpath='{.items[*].endpoints[*].hints}{"\n"}'
```

:white_check_mark: **Expect:** `<none>` for both zones, because nothing labels them on `pair`, and so an empty hints line.

**Why:** `PreferClose` on this cluster is a no-op that falls back to all endpoints. **That fallback is correct behaviour, not a failure.** `topology.go` is explicit that an unusable hint must not blackhole traffic. Find the line that says so.

## Takeaway

> kube-proxy's unit of work is the service port (namespace, name, port name, protocol), and both of its maps are keyed on it.

## Write down

- [ ] The six-row table, with `file:line` for each answer.
- [ ] The service-port key, as one sentence.
- [ ] The prediction table.
- [ ] The `endpointschangetracker.go` row is one of [P6's three owed citations](../../phases/06-kubelet-node.md#capstone). Mark it as such. It is not *repaid* until [lab 18](18-the-tracker-between-two-syncs.md) confirms it against a running proxy.

## Clean up

```sh
kubectl -n mynet delete svc web
```

That removes the one Service you created for the check. **The topology stays.**

??? info "Resource notes"
    Reading. No change.
