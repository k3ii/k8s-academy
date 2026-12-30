<a id="7c2-it-was-dns"></a>
# 7.C2 — a resolver that lies, and a five-check method that clears it four times out of five

!!! abstract "At a glance"
    **You will build:** drill [7.C2](../../phases/07-networking.md#chaos). The same application broken twice through DNS: once so that resolution **fails**, and once so that resolution **succeeds and is wrong**. You run [lab 25's](25-a-name-resolved-in-five-hops.md) diagnostic checklist in order against both, and score each check *clean* or *hit*. The deliverable is the scored checklist, not the outage.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with Chaos Mesh and the `dns` namespace both up. You need [lab 25](25-a-name-resolved-in-five-hops.md) for the five hops, the checklist and the `dns` namespace, and [lab 20](20-7c1-a-partition-named-by-path.md) for Chaos Mesh. `dnsServer.create=true` in [the strand's install block](../../strands/chaos.md#install) exists for this drill and no other; this is where the flag is spent.

## Why this matters

A diagnostic checklist you have only run against a healthy cluster is a list of commands. One you have run against a fault it mostly misses is a method. DNS faults are where a checklist is most tempting and least tested, and a resolver that answers *wrongly* produces an error message that never mentions DNS. This drill finds out which of the five checks can see a DNS fault injected at the pod, and which are structurally blind to it.

## Setup

### 1. Record a baseline and a pod address

The whole signature of this fault class is *name fails, address works*, and you can't show that without writing the address down first:

```sh
kubectl -n dns run app --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --command -- sleep 3600
kubectl -n dns get pods -o wide          # note one web pod IP and the ClusterIP of web
kubectl -n dns exec app -- cat /etc/resolv.conf | tee /tmp/resolv.baseline
kubectl -n dns exec app -- getent hosts web
kubectl -n dns exec app -- curl -sS -m3 http://web/hostname; echo
kubectl -n dns exec app -- curl -sS -m3 http://<web-pod-ip>:8080/hostname; echo
kubectl -n dns exec app -- nslookup -type=SRV web.dns.svc.cluster.local.
kubectl -n chaos-mesh get pods -l app.kubernetes.io/component=chaos-dns-server
```

:white_check_mark: **Expect:** a saved `resolv.conf` with `nameserver 10.96.0.10`, the name resolving to the ClusterIP, a pod name from both `curl`s, an SRV answer for port 80, and one `chaos-dns-server` pod `Running`.

## Steps

### 1. Part 1, the honest failure

`action: error` returns `SERVFAIL` for matching names:

```sh
kubectl apply -f - <<'YAML'
apiVersion: chaos-mesh.org/v1alpha1
kind: DNSChaos
metadata: {name: dns-servfail, namespace: dns}
spec:
  action: error
  mode: all
  patterns: ["web.dns.svc.cluster.local"]
  selector:
    namespaces: [dns]
    labelSelectors: {run: app}
YAML
kubectl -n dns exec app -- getent hosts web; echo "exit=$?"
kubectl -n dns exec app -- curl -sS -m3 http://web/hostname; echo "exit=$?"
kubectl -n dns exec app -- curl -sS -m3 http://<web-pod-ip>:8080/hostname; echo "exit=$?"
```

:white_check_mark: **Expect:** `getent` exits non-zero, the `curl` by name fails to resolve, and the `curl` by address still returns a pod name. *Name fails, address works.*

### 2. Part 2, run the checklist and score it

Five checks, in [lab 25's](25-a-name-resolved-in-five-hops.md) order, against a fault that is live right now:

```sh
kubectl -n dns exec app -- cat /etc/resolv.conf | diff /tmp/resolv.baseline -    # hop 1
kubectl -n kube-system get svc kube-dns -o wide                                  # hop 3
kubectl -n kube-system get pods -l k8s-app=kube-dns -o wide                      # hop 4
kubectl -n kube-system get endpointslices -l k8s-app=kube-dns                    # hop 4
kubectl -n kube-system logs -l k8s-app=kube-dns --tail=20                        # hop 4
kubectl -n dns exec app -- getent hosts kube-dns.kube-system                     # a second name
kubectl -n dns exec app -- nslookup -type=SRV web.dns.svc.cluster.local.
```

| Check | Hop it tests | Clean or hit | What it actually proved |
|---|---|---|---|
| `resolv.conf` unchanged? | 1 | | |
| `kube-dns` Service and ClusterIP present? | 3 | | |
| CoreDNS pods `Ready`, EndpointSlice populated? | 4 | | |
| CoreDNS logs show the query? | 4 | | |
| A *different* name resolves? | 2–5 | | |

:white_check_mark: **Expect:** **one hit and four clean.**

- **Hit:** the `resolv.conf` diff. The `nameserver` line now points at a different ClusterIP: the `chaos-dns-server` Service, not `10.96.0.10`.
- **Clean:** the `kube-dns` Service is healthy, CoreDNS is `Ready` with a full EndpointSlice, and a different name resolves.
- **Clean, but blind:** the real CoreDNS's logs show nothing. It never received the query, but lab 25 also removed `log`, so its logs would be silent either way. Record that this check proved nothing. A silence only counts as evidence when you know the logger was on, and this is the check people skip.
- The SRV lookup gets `SERVFAIL` too. `action: error` fails every record type for a matching name.

### 3. Part 3, name the primitive from evidence

[The mechanism table](../../strands/chaos.md#mechanisms) claims one Linux primitive per fault. Find this one rather than reciting it. There are only two places a redirect can live, and two commands tell them apart:

```sh
kubectl -n dns exec app -- nslookup web.dns.svc.cluster.local | grep -i '^Server'
ssh zain@10.10.10.131 'sudo nsenter -t $(sudo crictl inspect --output go-template --template "{{.info.pid}}" $(sudo crictl ps -q --name app)) -n iptables-save -t nat | grep -i 53'
```

:white_check_mark: **Expect:** `Server:` is the `chaos-dns-server` ClusterIP, and the netns has no NAT rule for port 53.

**Why:** either the pod's view of its resolver changed, or its packets are being sent somewhere else with its view intact. Here the view changed: the chaos-daemon rewrote the `nameserver` line in the container's `/etc/resolv.conf`. That is why check 1 is the one check that can see this fault. Write down the output that decided it.

### 4. Part 4, the lie that looks like an answer

Delete the first fault and apply the second:

```sh
kubectl -n dns delete dnschaos dns-servfail
kubectl apply -f - <<'YAML'
apiVersion: chaos-mesh.org/v1alpha1
kind: DNSChaos
metadata: {name: dns-random, namespace: dns}
spec:
  action: random
  mode: all
  patterns: ["web.dns.svc.cluster.local"]
  selector:
    namespaces: [dns]
    labelSelectors: {run: app}
YAML
kubectl -n dns exec app -- getent hosts web; echo "exit=$?"
kubectl -n dns exec app -- getent hosts web; echo "exit=$?"
kubectl -n dns exec app -- curl -sS -m3 http://web/hostname; echo "exit=$?"
kubectl -n dns exec app -- curl -sS -m3 -v http://web/hostname 2>&1 | head -5
kubectl -n dns exec app -- nslookup -type=SRV web.dns.svc.cluster.local.
```

Run the five checks from step 2 again and score a second table.

:white_check_mark: **Expect:**

- `getent` **succeeds**, with a different address each call.
- `curl` fails with a **timeout**, not a refusal. The error says *connection timed out*, names an IP nobody recognises, and doesn't contain the word DNS anywhere. That is the shape that gives this drill its name.
- The SRV lookup is answered **correctly** while the A record is being lied about.
- The same score as part 1: `resolv.conf` is the only hit.

**Why the SRV answer is correct:** `random` rewrites only A and AAAA answers and passes every other type through. [The fault's own limits](../../strands/chaos.md#catalogue) are suffix-only wildcards, and record-type coverage that depends on the action. A fault that covers one record type is a sharper instrument than one that covers all of them, and it shows a partial DNS failure is real, not an artefact of this tool.

## Gate

The drill counts when you can state, in one sentence and without looking, **which check in the table is the only one that fires** for each of the two faults, and why the other four are structurally unable to.

:white_check_mark: **Expect:** the `resolv.conf` diff, for both. The other four look at the real CoreDNS and its Service, and the fault routes the pod around all of them.

## Takeaway

> A DNS fault injected at the pod leaves every cluster-side check healthy. The pod's own `resolv.conf` is the one place it shows, and a resolver that lies produces an error that never says DNS.

## Write down

- [ ] The scored five-row table for each of the two actions.
- [ ] The primitive from part 3, with its evidence.
- [ ] The checklist rewritten as **six** checks, the new one being whichever question would have found this in under a minute. That rewritten checklist is [the phase checklist's](../../phases/07-networking.md#checklist) DNS item, and it is now yours rather than the talk's.

## Clean up

```sh
kubectl -n dns delete dnschaos --all
kubectl -n dns exec app -- cat /etc/resolv.conf | diff /tmp/resolv.baseline - && echo restored
kubectl -n dns exec app -- getent hosts web
kubectl delete ns dns
```

:white_check_mark: **Expect:** `restored`, and `web` resolving to its ClusterIP again, before the namespace goes.

**Why check before deleting the namespace:** a chaos object whose finalizer didn't run leaves the fault in place. Finding that out here is cheaper than finding it in [lab 31](31-kube-proxy-replaced-by-map-lookups.md).

**The topology stays.** [Lab 27](27-adminnetworkpolicy-read-and-banked.md) only reads, and module 7.5 needs this cluster.

??? info "Resource notes"
    Nothing new. `chaos-dns-server` is already resident. It is the difference between [the strand's 512Mi and 582Mi figures](../../strands/chaos.md#install), about 70Mi, spent once at [lab 20](20-7c1-a-partition-named-by-path.md) and used only here. Chaos Mesh stays for now, and comes out before [lab 31](31-kube-proxy-replaced-by-map-lookups.md) for the reason [the index](README.md) sets out.
