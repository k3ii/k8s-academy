<a id="an-address-claimed-by-arp"></a>
# A LoadBalancer IP that exists only as an ARP reply, and the client address you can only keep by giving something up

!!! abstract "At a glance"
    **You will learn:** that a MetalLB L2 address is a node agreeing to answer ARP for it, and what `externalTrafficPolicy` costs and buys, measured with `agnhost`'s `/clientip` rather than argued.

    **You will build:** a working `type: LoadBalancer` Service on a bridge with no load balancer on it, the ARP reply that claims its address recorded from **outside both nodes**, and a table of the two policies, plus the rows that only appear when something goes wrong.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with `web` at two pods, one per node, from [lab 20](20-7c1-a-partition-named-by-path.md). You need [lab 16](16-a-clusterip-followed-to-its-kube-sep.md) and [lab 17](17-the-same-service-as-a-verdict-map.md), because the `KUBE-MARK-MASQ` condition you read there is the mechanism you measure here from the client side. [Lab 14's](14-the-model-files-before-the-machine.md) prediction table has its third and fourth rows scored here.

    **Keep it running:** MetalLB stays installed. [Lab 33](33-7c4-a-policy-that-reads-correct.md) uses an external client.

## Why this matters

On a bare-metal bridge there is no load balancer to give a Service an address, so something has to claim one. MetalLB in L2 mode does it with nothing more than ARP replies, and seeing that from a machine that is not a node removes the magic. The source-address trade-off behind `externalTrafficPolicy` is easy to recite and easy to get backwards, so here you measure both halves. This lab also records a limit it cannot cross, instead of hiding it.

## Setup

### 1. Read before you install

Read `network/external-lb-source-ip-preservation.md` and answer one question: **what does the document say you lose by preserving the source address?**

:white_check_mark: **Expect:** a one-line answer in your notes. It is not subtle and it is not a performance cost. Writing it first makes the measurements below a confirmation, not a discovery.

### 2. Check the address range is free

The lab bridge is shared with the persistent fleet, and [the addresses are allocated in the strand](../../strands/lab-topologies.md#addresses):

```sh
ssh hopper 'for i in 200 201 202; do ping -c1 -W1 10.10.10.$i >/dev/null 2>&1 && echo "10.10.10.$i IN USE"; done'
```

:white_check_mark: **Expect:** no output. Nothing answers on `.200`–`.202`.

### 3. Install MetalLB in L2 mode

```sh
helm repo add metallb https://metallb.github.io/metallb && helm repo update
helm install metallb metallb/metallb -n metallb-system --create-namespace \
  --set frrk8s.enabled=false \
  --set controller.resources.limits.memory=128Mi \
  --set speaker.resources.limits.memory=128Mi
kubectl -n metallb-system rollout status deploy/metallb-controller
kubectl apply -f - <<'YAML'
apiVersion: metallb.io/v1beta1
kind: IPAddressPool
metadata: {name: lab, namespace: metallb-system}
spec: {addresses: ["10.10.10.200-10.10.10.202"]}
---
apiVersion: metallb.io/v1beta1
kind: L2Advertisement
metadata: {name: lab, namespace: metallb-system}
spec: {ipAddressPools: [lab]}
YAML
kubectl -n metallb-system get pods -o wide
```

:white_check_mark: **Expect:** the controller `Running`, a `speaker` on each node, and both objects created.

**Why `frrk8s.enabled=false`:** recent charts deploy the FRR-K8s BGP stack by default. L2 mode does not need it, and it would cost memory the worker does not have.

## Steps

### 1. Expose `web` as a LoadBalancer

```sh
kubectl -n svc get pods -o wide          # one web pod per node, from lab 20's spread constraint
kubectl -n svc expose deployment web --name=web-lb --type=LoadBalancer --port=80 --target-port=8080
kubectl -n svc get svc web-lb -o wide
```

:white_check_mark: **Expect:** `EXTERNAL-IP` is `10.10.10.200`.

### 2. Find who answers ARP for it

Ask from `hopper`, which is on the bridge and is not a node. It is the only place the ARP question can be asked honestly:

```sh
ssh hopper
sudo ip neigh flush 10.10.10.200 2>/dev/null
ping -c2 10.10.10.200
ip neigh show 10.10.10.200
for h in 130 131; do echo -n "10.10.10.$h "; ssh zain@10.10.10.$h "ip link show | grep -A1 ether | head -2 | tr -s ' '"; done
```

:white_check_mark: **Expect:** the MAC for `.200` is the **worker's** NIC, not a MAC of its own. Whether `ping` gets a reply does not matter; the neighbour entry is the evidence.

**Why the worker and never the control plane:** kubeadm labels the control plane `node.kubernetes.io/exclude-from-external-load-balancers`, and MetalLB's speaker will not announce from a node with that label. There is no load balancer. There is a node that has agreed to answer for an address that is not configured on any of its interfaces.

### 3. Confirm the address is on no interface

```sh
ssh zain@10.10.10.131 'ip addr show | grep 10.10.10.200 || echo "not configured"'
```

:white_check_mark: **Expect:** `not configured`. That absence is the whole trick, and it is worth confirming rather than assuming.

### 4. Measure the client address under `Cluster`

`agnhost` reports the source address that arrived:

```sh
ssh hopper 'for i in 1 2 3 4 5 6; do curl -s http://10.10.10.200/clientip; echo; done'
```

:white_check_mark: **Expect:** an address of the **worker**, not `hopper`'s `10.10.10.110`. For the pod on the control plane it is the worker's LAN address; for the pod on the worker it is the worker's pod-bridge gateway. Requests are served by pods on both nodes.

**Why:** the packet arrived at the worker and may be forwarded to the other node. kube-proxy marks it for masquerade so the reply comes back through the same node, and that SNAT replaces the client's address.

### 5. Measure it again under `Local`

```sh
kubectl -n svc patch svc web-lb -p '{"spec":{"externalTrafficPolicy":"Local"}}'
ssh hopper 'sudo ip neigh flush 10.10.10.200; ping -c2 10.10.10.200; ip neigh show 10.10.10.200'
ssh hopper 'for i in 1 2 3 4 5 6; do curl -s http://10.10.10.200/clientip; echo; done'
```

Fill in the table from what you measured:

| Policy | source address `agnhost` sees | which nodes answer ARP | which pods can serve | second hop? |
|---|---|---|---|---|
| `Cluster` | | | | |
| `Local` | | | | |

:white_check_mark: **Expect:** `hopper`'s own `10.10.10.110`, the worker still answering ARP, only the worker's pod serving, and **no second hop**. That is the trade the design doc named, and now you have both halves measured.

### 6. Break `Local` with one replica

```sh
kubectl -n svc scale deployment web --replicas=1                  # one endpoint, on one node
kubectl -n svc get pods -o wide
ssh hopper 'sudo ip neigh flush 10.10.10.200; ping -c2 -W2 10.10.10.200; ip neigh show 10.10.10.200; curl -s -m3 http://10.10.10.200/clientip || echo NO-ANSWER'
```

If the remaining pod is on the worker, force the other case once:

```sh
kubectl cordon <the worker node>
kubectl -n svc delete pod -l app=web
kubectl -n svc get pods -o wide                                   # now on the control plane
ssh hopper 'sudo ip neigh flush 10.10.10.200; ping -c2 -W2 10.10.10.200; ip neigh show 10.10.10.200; curl -s -m3 http://10.10.10.200/clientip || echo NO-ANSWER'
kubectl uncordon <the worker node>
```

:white_check_mark: **Expect:** with the pod on the worker, the address works as before. With the pod on the control plane, **no node answers ARP** (`FAILED` or `INCOMPLETE`) and `NO-ANSWER`, although the Service has one Ready endpoint.

**Why:** under `Local`, a speaker announces only from a node with a ready local endpoint, and the only node with one is the node MetalLB may not announce from. **A `Local` LoadBalancer's availability is a function of where the scheduler put the pods.** That is why `Local` is not a free upgrade, and it scores [lab 14's](14-the-model-files-before-the-machine.md) third and fourth prediction rows.

### 7. Scale to zero

```sh
kubectl -n svc scale deployment web --replicas=0
ssh hopper 'sudo ip neigh flush 10.10.10.200; ping -c2 -W2 10.10.10.200; curl -s -m3 http://10.10.10.200/clientip || echo NO-ANSWER'
```

:white_check_mark: **Expect:** no ARP reply and `NO-ANSWER`. With no endpoints, the address stops existing entirely.

### 8. Record the limit from the Mac

Scale back to two, then curl from both places:

```sh
kubectl -n svc scale deployment web --replicas=2 && kubectl -n svc rollout status deployment web
ssh hopper 'curl -s http://10.10.10.200/clientip; echo'
curl -s http://10.10.10.200/clientip; echo                        # from the Mac
```

:white_check_mark: **Expect:** `hopper` sees its own address. The Mac sees the **bastion's** address, not its own.

**Why:** `hopper` is on the bridge, so its address is genuinely preserved. A request from the Mac reaches the bridge through NAT, so the preservation you measured is real, but the client you care about is invisible behind it. That is what [the source-reading strand means](../../strands/source-reading.md#area-5-networking) by a NAT'd bridge with no physical port making this a lab in itself. Put both results in the table; **the honest deliverable is the pair, not the one that looks better.**

## Takeaway

> An L2 LoadBalancer IP is an ARP reply from a node that agreed to give it. `Local` keeps the client's address by giving up the second hop, and with it any node that has no endpoint.

## Write down

- [ ] The table, including the one-replica and zero-replica rows.
- [ ] The ARP evidence: the MAC and the node it belongs to, and why the control plane never answers.
- [ ] The two-source-address finding, `hopper` and the Mac.
- [ ] One sentence naming what a cloud provider's load balancer does that MetalLB in L2 mode cannot. There is more than one answer; one is about bandwidth and one is about failover time.

## Clean up

Restore the replica count and drop the LoadBalancer, but **keep MetalLB installed**. [Lab 33](33-7c4-a-policy-that-reads-correct.md) uses an external client, and re-creating the pool later costs more than the memory it holds.

```sh
kubectl -n svc scale deployment web --replicas=2
kubectl -n svc delete svc web-lb
ssh hopper 'ping -c1 -W2 10.10.10.200 || echo GONE'
```

:white_check_mark: **Expect:** two `web` pods, one per node, and `GONE`.

**The topology stays.**

??? info "Resource notes"
    MetalLB is small: one controller and a `speaker` DaemonSet, each capped at 128Mi, so around **250–300 Mi across two nodes**. With [Chaos Mesh's 582 Mi](../../strands/chaos.md#install) already resident, the cluster now carries about 900 Mi of tooling inside 5.0GB of guests. That is comfortable, and it is the high-water mark until [lab 31](31-kube-proxy-replaced-by-map-lookups.md), where **Chaos Mesh comes out before Cilium goes in**. [The index](README.md) explains why that order is the smallest change, rather than raising a guest.
