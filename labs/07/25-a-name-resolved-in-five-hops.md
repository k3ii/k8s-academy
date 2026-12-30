<a id="a-name-resolved-in-five-hops"></a>
# One `curl` by name, counted in DNS queries and mapped to five distinct hops

!!! abstract "At a glance"
    **You will learn:** that resolving `web` from inside a pod costs two queries and resolving `github.com` from the same pod costs **eight**, and that both answers travel the same nftables verdict map [lab 17](17-the-same-service-as-a-verdict-map.md) read. A DNS lookup is a *client* of this phase's datapath, not a layer beside it.

    **You will build:** a five-name query table counted from CoreDNS's own log, and the five hops of a lookup, each naming the component that acts and the artifact it reads.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [lab 17](17-the-same-service-as-a-verdict-map.md) for the map that `10.96.0.10` resolves through, and [lab 15](15-the-reconciler-and-its-packing-heuristic.md) for the EndpointSlice that CoreDNS itself watches.

    **Keep it running:** the `dns` namespace and both of its Services stay for [lab 26](26-7c2-it-was-dns.md).

## Why this matters

"It was DNS" is the most common answer in networking incidents, and the least examined. Counting the queries one lookup really makes shows the `ndots` trap as a number, not a rumour. Following the answer back through a ClusterIP shows DNS depends on the Service datapath you just studied. The hop map you build here is what [lab 26](26-7c2-it-was-dns.md) runs its diagnostic checklist against.

## Setup

### 1. Answer three questions before measuring

Answer the first two from the *It Wasn't DNS* talk ([`talks.md#networking`](../../strands/talks.md#networking)) and the third from source:

| Read | Answer from it |
|---|---|
| The talk's diagnostic procedure | What are its **first three checks**, in order, and which of the three do people skip? |
| The same talk on `ndots` | Why is `ndots:5` the default when the names it exists to serve have one or two dots? |
| `pkg/kubelet/network/dns/dns.go`, the function that composes the file | **Who writes a pod's `/etc/resolv.conf`**, from which config field, and what do `dnsPolicy: ClusterFirst`, `Default` and `None` each select? Give the `file:line` for the search-list assembly. |

:white_check_mark: **Expect:** three written answers. The third is the one that matters for the rest of the phase. The kubelet composes the file and the runtime writes it into the pod sandbox. It is **not** the node's own `/etc/resolv.conf` and it is **not** written by CoreDNS.

### 2. Create a namespace of its own

The module 7.3 namespace is called `svc`, and `web.svc.svc.cluster.local` is a name no reader should have to parse:

```sh
kubectl create ns dns
kubectl -n dns create deployment web --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --replicas=2 -- /agnhost netexec --http-port=8080
kubectl -n dns expose deployment web --port=80 --target-port=8080
kubectl -n dns expose deployment web --name=web-headless --cluster-ip=None --port=80 --target-port=8080
```

:white_check_mark: **Expect:** two `web` pods `Running`, a `web` Service with a ClusterIP, and `web-headless` with `CLUSTER-IP` `None`.

### 3. Back up CoreDNS's config, then add `log`

One plugin turns CoreDNS into an instrument. Nothing else in this lab needs a change:

```sh
kubectl -n kube-system get configmap coredns -o jsonpath='{.data.Corefile}' | tee ~/corefile.orig
kubectl -n kube-system get configmap coredns -o yaml | sed '/resourceVersion:/d' > ~/coredns-cm.orig.yaml
kubectl -n kube-system edit configmap coredns     # add a line `log` inside the `.:53 { }` block
kubectl -n kube-system rollout restart deployment coredns
kubectl -n kube-system rollout status deployment coredns
```

:white_check_mark: **Expect:** the original `Corefile` printed, two backup files in your home directory, and CoreDNS rolled out again.

**Why strip `resourceVersion`:** the edit changes it. A backup that still carries the old one makes `kubectl replace` fail with a conflict at clean-up.

Read the `Corefile` you backed up before you edit it. The `kubernetes`, `cache`, `forward` and `ttl` directives each explain a measurement below. `log` runs before `cache` in CoreDNS's plugin chain, so a cached answer is still logged and `cache 30` won't hide queries from your counts.

## Steps

### 1. Hop 1: the file nobody in the pod wrote

```sh
kubectl -n dns run probe --image=registry.k8s.io/e2e-test-images/agnhost:2.47 \
  --restart=Never --command -- sleep 3600
kubectl -n dns exec probe -- cat /etc/resolv.conf
kubectl -n dns get pod probe -o jsonpath='{.spec.dnsPolicy}{"\n"}'
ssh zain@10.10.10.131 'sudo grep -i clusterDNS -A2 /var/lib/kubelet/config.yaml'
```

:white_check_mark: **Expect:**

- `nameserver 10.96.0.10`, matching the kubelet's `clusterDNS`.
- `search dns.svc.cluster.local svc.cluster.local cluster.local`, followed by any search domains from the node's own `resolv.conf`.
- `options ndots:5`.
- `dnsPolicy` is `ClusterFirst`.

### 2. Hops 2 and 3: count the queries

Read the counts from CoreDNS, not from the pod:

```sh
kubectl -n kube-system logs -l k8s-app=kube-dns --tail=0 -f > /tmp/dns.log 2>&1 &
kubectl -n dns exec probe -- getent hosts web                                   # A
kubectl -n dns exec probe -- getent hosts web.dns                       # B
kubectl -n dns exec probe -- getent hosts web.dns.svc.cluster.local     # C
kubectl -n dns exec probe -- getent hosts web.dns.svc.cluster.local.    # D
kubectl -n dns exec probe -- getent hosts github.com                            # E
sleep 2 && kill %1
grep -oE '"(A|AAAA) IN [^ ]+' /tmp/dns.log | sort | uniq -c
grep -c NXDOMAIN /tmp/dns.log
```

Fill this in from the log, one row per name, before reading the Expect:

| | Name asked for | Queries CoreDNS saw | NXDOMAINs among them |
|---|---|---|---|
| A | `web` | | |
| B | `web.dns` | | |
| C | `web.dns.svc.cluster.local` | | |
| D | `web.dns.svc.cluster.local.` | | |
| E | `github.com` | | |

:white_check_mark: **Expect:** **C and D differ**, and that is the lab. E costs eight queries: three search-list attempts and the real one, each doubled by A and AAAA, for a name that has nothing to do with this cluster.

**Why:** `web.dns.svc.cluster.local` has four dots, and four is less than five. So the resolver appends the search list *first*, and asks for names like `web.dns.svc.cluster.local.dns.svc.cluster.local` before it ever tries the name you typed. Only the trailing dot in D declares the name absolute.

:warning: **If E costs more than eight:** the kubelet copied the node's search domains into the pod's search list. Each extra domain adds two queries.

That is the `ndots` trap in one table. The fixes for a chatty cluster are a trailing dot, a `dnsConfig` with a lower `ndots`, CoreDNS's `autopath` plugin, or `NodeLocal DNSCache`: **four fixes at four different layers**. Name them even though none is installed here.

### 3. Hop 4: the nameserver is a Service

```sh
kubectl -n kube-system get pods -l k8s-app=kube-dns -o wide
kubectl -n dns exec probe -- getent hosts kube-dns.kube-system
ssh zain@10.10.10.131 "sudo nft list map ip kube-proxy service-ips | grep -E '\.10 |53'"
```

:white_check_mark: **Expect:** the `nameserver` address is a ClusterIP with **no process listening on it anywhere**. It is resolved by the same map lookup as any other Service: `10.96.0.10` has entries in `service-ips` for port 53.

### 4. Hop 5: a headless name skips the DNAT

```sh
kubectl -n dns exec probe -- getent hosts web-headless
kubectl get endpointslices -n dns -o custom-columns=NAME:.metadata.name,ADDR:.endpoints[*].addresses
```

:white_check_mark: **Expect:** the headless name returns **pod addresses directly**, matching the EndpointSlice, and skips the second DNAT entirely.

### 5. Find where CoreDNS gets its answers

Answer from the `Corefile`'s `kubernetes` directive and CoreDNS's ClusterRole:

```sh
kubectl get clusterrole system:coredns -o jsonpath='{range .rules[*]}{.resources}{"\t"}{.verbs}{"\n"}{end}'
```

:white_check_mark: **Expect:** `list` and `watch`, with no `get`, on endpoints, services, pods and namespaces, and on endpointslices.

**Why:** **CoreDNS answers from its own watch cache.** It asks the API server nothing at query time, so a DNS answer is as stale as an informer, and never as stale as etcd.

## Takeaway

> A pod's DNS lookup is a file the kubelet wrote, a search list that multiplies queries, and a ClusterIP that the Service datapath resolves. DNS is a client of the datapath, not a layer beside it.

## Write down

- [ ] The five hops as five lines, each naming *the component that acts* and *the artifact it reads*.
- [ ] The A–E query table.
- [ ] [The checklist's](../../phases/07-networking.md#checklist) DNS diagnostic checklist in the talk's order, with the hop number each check tests written beside it. That mapping is the deliverable, because [lab 26](26-7c2-it-was-dns.md) runs the checklist against a fault chosen to be invisible to four of its five checks.

## Clean up

```sh
kubectl -n dns delete pod probe
kubectl -n kube-system replace -f ~/coredns-cm.orig.yaml
kubectl -n kube-system rollout restart deployment coredns
kubectl -n kube-system get configmap coredns -o jsonpath='{.data.Corefile}' | diff - ~/corefile.orig && echo restored
```

:white_check_mark: **Expect:** `restored`.

The `dns` namespace and both Services **stay**. [Lab 26](26-7c2-it-was-dns.md) breaks resolution and needs a name that worked ten minutes ago. Keep `~/corefile.orig` too: `DNSChaos` steers pods at a *different* DNS server rather than editing this file, and the comparison is how you catch it.

**The topology stays.**

??? info "Resource notes"
    One `sleep` pod and a restarted CoreDNS Deployment. The `log` plugin's cost is log volume, not memory. It comes out at clean-up so that the noise floors of [drill 7.C1](20-7c1-a-partition-named-by-path.md) and 7.C2 stay comparable.
