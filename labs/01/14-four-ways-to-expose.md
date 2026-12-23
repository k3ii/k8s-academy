<a id="four-ways-to-expose"></a>
# One Deployment, four exposures, four different components

!!! abstract "At a glance"
    **You will learn:** for ClusterIP, NodePort, LoadBalancer and Ingress, the component that makes each one work, and the OSI layer it works at. You'll also see what stops working when you remove that component.

    **You will build:** a MetalLB install and the first `IPAddressPool` in the curriculum, plus ingress-nginx.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up, with `deploy/web`.

    **Keep it running:** MetalLB, ingress-nginx and the pool stay for every later phase. [The capstone](23-the-multi-service-app.md) needs them.

## Why this matters

Each Service type is made real by a different component, at a different layer. Knowing which one tells you where to look when exposure breaks. This lab also installs MetalLB, which every later phase inherits. [The strand records `.200`–`.250` as reserved in prose only](../../strands/lab-topologies.md#unverified). No pool object exists yet, so the one you write in step 3 is the first.

## Steps

### 1. ClusterIP: reach it from three places

```sh
kubectl expose deploy/web --port=80
kubectl run probe --rm -it --image=busybox --restart=Never -- wget -qO- web
```

Then try to reach the Service from the node's shell, and from the Mac.

:white_check_mark: **Expect:** it works from the pod only. The other two attempts fail, for different reasons.

**Why:** the node fails for a different reason than the Mac. The node has the `iptables` and IPVS rules, but it isn't a cluster member for DNS.

### 2. NodePort: hit both nodes

Change the Service type, find the allocated port, and hit it on *both* node addresses, including the node with no pod on it:

```sh
kubectl patch svc web -p '{"spec":{"type":"NodePort"}}'
NP=$(kubectl get svc web -o jsonpath='{.spec.ports[0].nodePort}')
curl -s http://10.10.10.130:$NP
curl -s http://10.10.10.131:$NP
```

:white_check_mark: **Expect:** both nodes answer, including the one with no pod.

**Why:** `kube-proxy` programmed a rule that forwards to the other node. That second hop is invisible here. It is the subject of [P7](../../phases/07-networking.md).

### 3. LoadBalancer: install MetalLB and write the pool

Install MetalLB. Then write the pool and the advertisement:

```yaml
apiVersion: metallb.io/v1beta1
kind: IPAddressPool
metadata: {name: lab, namespace: metallb-system}
spec:
  addresses: ['10.10.10.200-10.10.10.250']
---
apiVersion: metallb.io/v1beta1
kind: L2Advertisement
metadata: {name: lab, namespace: metallb-system}
spec:
  ipAddressPools: [lab]
```

!!! note
    Commit this pool. It is a lab asset, not scratch.

Switch the Service to `LoadBalancer` and watch it get an address:

```sh
kubectl patch svc web -p '{"spec":{"type":"LoadBalancer"}}'
kubectl get svc web -w
```

Then prove *how* it works, from a node. Use `ip neigh` and `arping` on the new address.

:white_check_mark: **Expect:**

- `EXTERNAL-IP` changes from `<pending>` to an address in the pool.
- One node answers ARP for an address that no interface owns.

**Why:** MetalLB's L2 mode is one node answering ARP. There's no protocol and no load balancing across nodes, just a gratuitous ARP and a claim.

### 4. Ingress: two backends behind one VIP

Install ingress-nginx, and give its own Service a VIP from the same pool. Write one Ingress with a path rule and a host rule, pointing at two different backend Services.

:white_check_mark: **Expect:** you reach both backends through the single VIP.

### 5. Open the Service from the Mac

Open it in a browser on the Mac, using [the forward from the strand](../../strands/lab-topologies.md#access).

:white_check_mark: **Expect:** the page loads in the browser.

### 6. Remove one component at a time

Record what breaks each time, and restore the component before you move on:

- Scale the MetalLB controller to zero, then create a new LoadBalancer Service.
- Scale the ingress controller to zero, then request a host rule again.
- Stop `kube-proxy` on the worker only. You can't delete a DaemonSet from one node, so pin it to the control plane instead. Then retry the existing NodePort on the worker, and create a second NodePort Service and try that on both nodes.

For the `kube-proxy` case, use your control-plane node's name:

```sh
kubectl -n kube-system patch ds kube-proxy \
  -p '{"spec":{"template":{"spec":{"nodeSelector":{"kubernetes.io/hostname":"<cp-node>"}}}}}'
kubectl -n kube-system get pods -l k8s-app=kube-proxy -o wide    # one pod, on the control plane
```

To restore it, set the same key to `null` in the same patch.

:white_check_mark: **Expect:**

- With the MetalLB controller stopped, the new Service sits at `<pending>` until you scale it back.
- With `kube-proxy` gone from the worker, the old NodePort **still answers** there. The new Service's NodePort answers on the control plane only.

**Why:** a LoadBalancer Service with no controller to give it an address is what you get on any cluster with no cloud provider. It's worth seeing once. `kube-proxy` is not in the data path. It writes rules into the node's kernel, and the rules stay when it stops. Nothing changes until something new needs a rule.

## Takeaway

> Each exposure is made real by a different component. When it breaks, the component tells you where to look.

## Write down

- [ ] The four-row table: the exposure, its component, its layer, and the symptom when the component is gone. [The checklist](../../phases/01-operate-shallow.md#checklist) asks for the four types with their components.

## Clean up

Delete the probe pods and any extra Services. **Keep MetalLB, ingress-nginx and the pool.** The topology stays up.

??? info "Resource notes"
    MetalLB is a controller plus one speaker per node. With ingress-nginx, it costs about 250Mi across the two nodes. Both stay up for the rest of the phase, because [the capstone](23-the-multi-service-app.md) needs them. That fits in `pair`'s worker headroom, but it's the phase's first standing cost: from here on, the worker has room for one application fewer.
