<a id="kube-proxy-replaced-by-map-lookups"></a>
# The same DNAT, a third time: chains, then a verdict map, then a map entry with no netfilter in it

!!! abstract "At a glance"
    **You will build:** Cilium installed on [`pair`](../../strands/lab-topologies.md#pair) in kube-proxy-replacement mode, and **`web`'s ClusterIP→backend mapping shown three ways from your own saved evidence**: the `KUBE-SVC`/`KUBE-SEP` chains from [lab 16](16-a-clusterip-followed-to-its-kube-sep.md), the verdict map from [lab 17](17-the-same-service-as-a-verdict-map.md), and `cilium bpf lb list`. One Service, three representations, one with no kube-proxy behind it at all.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [lab 30](30-a-drop-decided-by-a-map-entry.md), so that "Cilium uses eBPF" is a statement about a hook you have attached a program to yourself. You also need the two dumps saved on `.131`: `/root/nat-iptables-mode.rules` from [lab 16](16-a-clusterip-followed-to-its-kube-sep.md) and `/root/kp-nftables-mode.nft` from [lab 17](17-the-same-service-as-a-verdict-map.md). Without them, this lab is a demo instead of a comparison.

    **Keep it running:** Cilium is now this cluster's CNI. Labs 32, 33 and 34 use it.

## Why this matters

This is the lab where the cluster's tenancy changes, and it ends the two-CNI arrangement that ran from lab 10. Three things come out before Cilium goes in, and each removal teaches something about state that outlives its owner. Then you set the third representation of one DNAT beside the two you already saved, and find that **the interesting difference is not the data structure but which subsystem owns it**.

## Setup

Three removals, in this order. Read the resource notes first: they explain why.

### 1. Uninstall Chaos Mesh

```sh
helm uninstall chaos-mesh -n chaos-mesh && kubectl delete ns chaos-mesh
kubectl get crd | grep -c chaos-mesh.org        # not zero — uninstall does not remove CRDs
kubectl api-resources --api-group=chaos-mesh.org
```

:white_check_mark: **Expect:** the namespace gone, but a non-zero CRD count and the `chaos-mesh.org` resources still listed.

**Why:** Helm doesn't delete CRDs on uninstall. The drills that needed Chaos Mesh ([7.C1](20-7c1-a-partition-named-by-path.md), [7.C2](26-7c2-it-was-dns.md)) are done.

### 2. Move your plugin's conflist aside

```sh
ssh zain@10.10.10.131 'sudo mv /etc/cni/net.d/05-academy.conflist /root/05-academy.conflist.kept; ls /etc/cni/net.d'
ssh zain@10.10.10.131 'sudo ls /var/lib/cni/academy/*/ | head'      # your IPAM's remaining leases
```

:white_check_mark: **Expect:** `05-academy.conflist` gone from `/etc/cni/net.d`, and your lease files still listed.

**Why:** your conflist is numbered `05-`, and so is Cilium's (`05-cilium.conflist`). Moving yours aside isn't tidiness. It's the [discovery order from lab 10](10-the-plugin-the-kubelet-calls.md) deciding which plugin wires the next pod. Leave both and the choice is alphabetical. Once the pods are gone, run [your own `GC`](09-an-ipam-that-does-not-leak.md): it's the last chance to use it, and a leftover lease directory is a finding either way.

### 3. Remove kube-proxy, then its rules

```sh
kubectl -n kube-system delete ds kube-proxy
kubectl -n kube-system delete cm kube-proxy
ssh zain@10.10.10.131 'sudo nft list table ip kube-proxy | head -5'      # still there
ssh zain@10.10.10.130 'sudo nft list table ip kube-proxy | head -5'
```

:white_check_mark: **Expect:** the DaemonSet gone, and the `kube-proxy` table still present on both nodes.

**Why:** **the rules outlive the DaemonSet.** Deleting the controller doesn't undo its writes. It's the same property as [the netlink filter that survived `kill -9`](28-a-counter-loaded-attached-read-detached.md) and [the qdisc a dead helper pod orphans](../../strands/chaos.md#mechanisms).

Flush them by hand on both nodes, then check that the Service breaks *before* Cilium takes over, so you know which component makes it work again. kube-proxy in nftables mode writes an `ip6` table as well as the `ip` one whenever the node has IPv6 enabled, so delete both:

```sh
for n in 130 131; do ssh zain@10.10.10.$n 'sudo nft delete table ip kube-proxy; sudo nft delete table ip6 kube-proxy 2>/dev/null; sudo nft list tables'; done
kubectl -n svc exec <webpod> -- curl -sS -m3 http://<CLUSTERIP>/hostname; echo "exit=$?"
```

:white_check_mark: **Expect:** no `kube-proxy` table in either `nft list tables`, and the `curl` failing with a non-zero exit.

## Steps

### 1. Install Cilium

```sh
helm repo add cilium https://helm.cilium.io && helm repo update
helm install cilium cilium/cilium -n kube-system --version 1.17.6 \
  --set kubeProxyReplacement=true \
  --set k8sServiceHost=10.10.10.130 --set k8sServicePort=6443 \
  --set operator.replicas=1 \
  --set hubble.enabled=false \
  --set ipam.mode=kubernetes \
  --set cni.exclusive=false
kubectl -n kube-system rollout status ds/cilium
kubectl -n kube-system delete pod -l k8s-app=kube-dns
kubectl -n svc delete pod --all       # pods keep the network they were created with
kubectl -n svc get pods -o wide
```

:white_check_mark: **Expect:** the `cilium` DaemonSet rolled out on both nodes, and new `web` pods `Running` with addresses from Cilium, not from your plugin's `10.98.0.0/24`.

**Why `k8sServiceHost`:** with kube-proxy gone, nothing translates the `kubernetes` Service's ClusterIP until Cilium runs, so the agent must reach the API server at its real address.

**Why `cni.exclusive=false`:** this deliberately departs from the default, and the default is right for a real cluster. With it `true`, the agent renames every other conflist in `/etc/cni/net.d` to `*.cilium_bak`, which is what you want when one CNI owns a node. It's `false` here so [the capstone](34-the-capstone-a-network-you-wrote-and-a-drop-you-can-point-at.md) can put your plugin back on `.131` for one pod. Note what the `true` setting implies for a migration: there's no supported moment when two CNIs each half-own a node.

**Why delete the pods:** a running pod keeps the veth and addresses of whichever plugin created it. The cluster is only fully on Cilium once every pod has been recreated, CoreDNS included. Note what that means for a real cluster's CNI migration.

### 2. Show the three representations side by side

```sh
kubectl -n kube-system exec ds/cilium -- cilium-dbg status --brief
kubectl -n kube-system exec ds/cilium -- cilium-dbg status | grep -i 'kubeproxy\|routing\|masquerad'
kubectl -n kube-system exec ds/cilium -- cilium-dbg bpf lb list | grep -A3 <CLUSTERIP>
kubectl -n kube-system exec ds/cilium -- cilium-dbg service list | head
ssh zain@10.10.10.131 'sudo grep -c KUBE-SEP /root/nat-iptables-mode.rules; sudo grep -n <CLUSTERIP> /root/kp-nftables-mode.nft'
ssh zain@10.10.10.131 'sudo nft list tables; sudo bpftool prog show | grep -c "^[0-9]*:"; sudo bpftool map show | grep -c "^[0-9]*:"'
```

:white_check_mark: **Expect:**

- The `curl` from Setup step 3 works again, with **no `kube-proxy` table on either node**.
- `cilium-dbg status` reports `KubeProxyReplacement: True`.
- `bpftool prog show` has gone from a handful of programs to some dozens.
- The ClusterIP in `cilium bpf lb list` is **a key with a list of backend slots**: the same shape as [lab 17's map element](17-the-same-service-as-a-verdict-map.md), and nothing like [lab 16's chain per endpoint](16-a-clusterip-followed-to-its-kube-sep.md).

Fill in one row per representation:

| Representation | Where the ClusterIP appears | Where the backend appears | What performs the lookup |
|---|---|---|---|
| `KUBE-SVC`/`KUBE-SEP` chains ([16](16-a-clusterip-followed-to-its-kube-sep.md)) | | | |
| `service-ips` verdict map ([17](17-the-same-service-as-a-verdict-map.md)) | | | |
| `cilium bpf lb list` | | | |

**Why the table matters:** from your own three rows you can say that **the interesting difference between representations two and three is not the data structure but which subsystem owns it**.

:warning: **One honest surprise:** `nft list tables` isn't empty. Cilium still writes some rules. Finding out which, and why, is the last row of your notes.

### 3. Re-read the packet's life against the node

Re-read `lifeofapacket.rst` ([item 28](../../strands/source-reading.md#area-5-networking)) against `bpftool prog show` on the node. Answer two things you couldn't before writing your own program:

- **Which hooks does Cilium occupy, on which interfaces?**
- **At which of them does the service translation happen?** Is that before or after the point where [lab 30's](30-a-drop-decided-by-a-map-entry.md) program saw a ClusterIP rather than a pod address?

Then answer the question `iptables.rst` is really asking: which of kube-proxy's three backends does Cilium *skip*, and which is still underneath it for the traffic Cilium doesn't handle?

:white_check_mark: **Expect:** three written answers, each tied to a line of `bpftool` output.

### 4. Measure the memory

Measure rather than trusting the arithmetic, and record the number. P9 needs it:

```sh
for n in 130 131; do ssh zain@10.10.10.$n 'free -m | head -2; ps -o rss=,comm= -C cilium-agent'; done
```

:white_check_mark: **Expect:** a `cilium-agent` RSS figure on each node, and free memory left on the 2048MB worker.

:warning: **If the worker is under pressure,** `helm uninstall metallb -n metallb-system` is the next removal. It's named now so the decision isn't made under time pressure.

## Takeaway

> The same ClusterIP→backend mapping can be a chain list, a verdict map or an eBPF map entry. What changes is the subsystem that owns it, not the idea.

## Write down

- [ ] The three-row representation table.
- [ ] The `KubeProxyReplacement` line, and the before/after `bpftool prog show` counts.
- [ ] The sentence from `iptables.rst`, translated into your own evidence. [The capstone](34-the-capstone-a-network-you-wrote-and-a-drop-you-can-point-at.md) uses this entry to close [P6's third owed citation](../../phases/06-kubelet-node.md#capstone): `syncProxyRules` reprogramming nftables, a function no longer running on this cluster.

## Clean up

Nothing to remove: Cilium is now this cluster's CNI, and the next three labs use it. Confirm the state you leave behind, because [lab 32](32-the-prediction-scored-at-the-datapath.md) scores a prediction against it and a half-migrated cluster would score it wrong:

```sh
kubectl -n svc get pods -o wide          # every pod recreated under Cilium
kubectl -n kube-system get ds            # no kube-proxy
ssh zain@10.10.10.131 'ls /etc/cni/net.d'
```

:white_check_mark: **Expect:** every pod recreated, no `kube-proxy` DaemonSet, and `05-cilium.conflist` on `.131`.

**The topology stays** through [32](32-the-prediction-scored-at-the-datapath.md), [33](33-7c4-a-policy-that-reads-correct.md) and [the capstone](34-the-capstone-a-network-you-wrote-and-a-drop-you-can-point-at.md), which is where it goes.

??? info "Resource notes"
    **This is the phase's tightest moment, managed by ordering, not by more RAM.** Cilium is a DaemonSet with an agent per node plus an operator, and [the phase's ecosystem note](../../phases/07-networking.md#ecosystem) records that it is **not co-resident with the heavy tooling** on this host. Three tenants wanted to be resident at once here: [Chaos Mesh's 582Mi](../../strands/chaos.md#install), [MetalLB's 250–300Mi](21-an-address-claimed-by-arp.md), and Cilium. The smallest change that removes the clash is the removal above. **Chaos Mesh comes out, and the drills that needed it are already done.** [7.C3](19-7c3-delete-one-endpoint-rule.md) and [7.C4](33-7c4-a-policy-that-reads-correct.md) are by-hand and need nothing installed. No guest is resized, and [`forge` stays at 1536MB](../../strands/build-mechanics.md#forge).

    MetalLB stays because [lab 21's](21-an-address-claimed-by-arp.md) address pool is still in use and it's the smaller of the two.
