<a id="7c1-a-partition-named-by-path"></a>
# 7.C1 — the same partition through two different Linux primitives, and which of the four paths broke

!!! abstract "At a glance"
    **You will build:** drill [7.C1](../../phases/07-networking.md#chaos). A pod partition produced twice, once with `netem` and once with `iptables`. You get **`tc -s qdisc show` evidence for the first and a rule dump for the second**, and each run is labelled with which of [lab 1's](01-the-four-paths-and-what-p0-wired.md) four communication paths it severed and which it left alone.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [lab 1](01-the-four-paths-and-what-p0-wired.md) for the four paths and [lab 16](16-a-clusterip-followed-to-its-kube-sep.md)'s Service for something to partition. Chaos Mesh arrives on this cluster here.

    **Keep it running:** Chaos Mesh stays installed. [7.C2](26-7c2-it-was-dns.md) needs it.

## Why this matters

[The chaos strand claims](../../strands/chaos.md#mechanisms) one Linux primitive per fault. That claim is checkable, not decorative, and this drill checks it for two commands' cost. The same CRD, with the same field names, can be a queueing discipline or a packet filter, and the only way to know which is to look inside the pod's netns. The drill also shows that a partition leaves every control-plane view healthy.

## Setup

### 1. Install Chaos Mesh

Use the same install as [P6](../../phases/06-kubelet-node.md#chaos): [the strand's minimised block](../../strands/chaos.md#install) with the version pin and memory limits. The capability reading was done once, in P6; from there on it is one line of setup, and this is one of those lines.

```sh
helm repo add chaos-mesh https://charts.chaos-mesh.org && helm repo update
helm install chaos-mesh chaos-mesh/chaos-mesh -n chaos-mesh --create-namespace \
  --set controllerManager.replicaCount=1 --set dashboard.create=false --set dnsServer.create=true \
  --set chaosDaemon.runtime=containerd --set chaosDaemon.socketPath=/run/containerd/containerd.sock \
  --version 2.8.2 \
  --set controllerManager.resources.limits.memory=256Mi --set controllerManager.resources.requests.memory=192Mi \
  --set chaosDaemon.resources.limits.memory=100Mi --set chaosDaemon.resources.requests.memory=64Mi \
  --set dnsServer.resources.limits.memory=128Mi --set dnsServer.resources.requests.memory=96Mi
kubectl -n chaos-mesh get pods -o wide
```

:white_check_mark: **Expect:** the controller manager, one `chaos-daemon` and the DNS server, all `Running` and all on the worker. The control plane is tainted, so no chaos-daemon runs there, and nothing on `.130` can be injected.

### 2. Put one endpoint on each node

A partition between nodes should show as a *partial* failure, not an outage. The toleration lets the spread constraint use the tainted control plane:

```sh
kubectl -n svc patch deployment web --type=merge -p '{"spec":{"replicas":2,"template":{"spec":{"tolerations":[{"key":"node-role.kubernetes.io/control-plane","operator":"Exists","effect":"NoSchedule"}],"topologySpreadConstraints":[{"maxSkew":1,"topologyKey":"kubernetes.io/hostname","whenUnsatisfiable":"DoNotSchedule","labelSelector":{"matchLabels":{"app":"web"}}}]}}}}'
kubectl -n svc rollout status deployment web
kubectl -n svc get pods -o wide
```

:white_check_mark: **Expect:** two `web` pods, one on each node, both `Running`.

:warning: **If one pod stays `Pending`:** the toleration is missing. A spread constraint still counts a tainted node as a domain, so without it the second pod can never be placed. [Labs 21](21-an-address-claimed-by-arp.md) and [23](23-a-policy-nobody-enforces.md) rely on one pod per node, so fix it here.

### 3. Put a client on the control plane

```sh
kubectl -n svc run probe --image=registry.k8s.io/e2e-test-images/agnhost:2.47 \
  --overrides='{"spec":{"nodeName":"<the control-plane node>","tolerations":[{"operator":"Exists"}]}}' \
  --command -- sleep 3600
kubectl -n svc get pod probe -o wide
```

:white_check_mark: **Expect:** `probe` is `Running` on the control plane. Note its IP; part 2 needs it.

**Why `--command`:** the agnhost image's entrypoint is `/agnhost`. Without `--command`, `sleep 3600` becomes arguments to it, and agnhost has no `sleep` subcommand.

## Steps

### 1. Part 1, `netem`: apply 100% loss

A partition built out of a queueing discipline:

```sh
kubectl apply -f - <<'YAML'
apiVersion: chaos-mesh.org/v1alpha1
kind: NetworkChaos
metadata: {name: p7c1-loss, namespace: svc}
spec:
  action: loss
  mode: all
  selector: {namespaces: [svc], labelSelectors: {app: web}}
  loss: {loss: "100", correlation: "0"}
  direction: to
  duration: 5m
YAML
kubectl -n svc get networkchaos p7c1-loss
```

:white_check_mark: **Expect:** the object is accepted. Only the worker's `web` pod is injected, because only the worker runs a chaos-daemon.

**Why `direction: to`:** with no `target`, the webhook rejects `from` and `both` for netem actions. `to` with no target means *every packet the selected pods send*, to anywhere.

### 2. Find the primitive; don't take its word for it

```sh
kubectl -n svc exec probe -- sh -c 'for i in 1 2 3 4 5 6; do curl -s -m2 http://web.svc/hostname || echo FAIL; echo; done'
ssh zain@10.10.10.131 'sudo ip netns list | head'
ssh zain@10.10.10.131 'sudo nsenter -t $(sudo crictl inspect $(sudo crictl ps -q --label io.kubernetes.pod.name=<the worker web pod>) | jq -r .info.pid) -n tc -s qdisc show'
```

:white_check_mark: **Expect:**

- About half the `curl`s print `FAIL` after a two-second **timeout**. The other half reach the `web` pod on the control plane.
- A `netem` qdisc on the pod's `eth0`, with a `dropped` counter that climbs while you `curl`.
- `tc -s qdisc show` is the whole of the evidence.

**Why a timeout:** nothing answers. That separates this drill from [7.C3](19-7c3-delete-one-endpoint-rule.md)'s refusal at the client, before any further investigation.

### 3. Fill the four-path table for part 1

Fill the table from measurement, not from the CRD:

| Path | Broken? | How you checked |
|---|---|---|
| container ↔ container within the `web` pod | | a second process in the same netns |
| pod ↔ pod across nodes (`probe` → `web`) | | the `curl` above |
| pod ↔ pod on the same node | | a second pod on `.131` |
| `web` pod → outside the cluster | | `ping 1.1.1.1` from inside |

:white_check_mark: **Expect:** only the first row survives. `netem` sits on `eth0`, so loopback is untouched, and every packet that leaves through `eth0` is lost, whatever its destination.

### 4. Part 2, `partition`: same symptom, different mechanism

Replace the loss with a partition aimed at one address, the `probe` pod's IP:

```sh
kubectl -n svc delete networkchaos p7c1-loss
kubectl apply -f - <<'YAML'
apiVersion: chaos-mesh.org/v1alpha1
kind: NetworkChaos
metadata: {name: p7c1-part, namespace: svc}
spec:
  action: partition
  mode: all
  selector: {namespaces: [svc], labelSelectors: {app: web}}
  direction: both
  externalTargets: ["<probe's pod IP>"]
  duration: 5m
YAML
ssh zain@10.10.10.131 'sudo nsenter -t <same pid> -n sh -c "tc -s qdisc show; iptables-legacy -S"'
```

:white_check_mark: **Expect:**

- `tc` back to its default qdisc, with no `netem`.
- The rules in `iptables-legacy -S` instead: `CHAOS-INPUT` and `CHAOS-OUTPUT` chains that drop traffic matching an ipset.
- The `curl` loop from `probe` again fails about half the time, with a timeout.

**Why `iptables-legacy`:** the chaos-daemon writes its rules with the legacy backend. The node's `iptables` is the nft one and would show an empty ruleset.

**Why `externalTargets` and not a `target` selector:** a `target` selector injects rules into the target pods too, and `probe` runs on the control plane, where no chaos-daemon runs. An IP target needs only the `web` side.

### 5. Fill the table again for part 2

Repeat the four checks from step 3 with `p7c1-part` in place.

:white_check_mark: **Expect:** only the cross-node row is broken. The same-node pod and the outside world still answer.

**Why:** the blast radius is set by the target, not by the action. Part 1 had no target and cut everything; part 2 named one address and cut one path. The rows that change between the two runs are the deliverable.

## Verify from outside

Check the control plane's view while either chaos object is active:

```sh
kubectl -n svc get endpointslice -o json | jq -c '.items[].endpoints[]|{ip:.addresses[0],c:.conditions}'
kubectl -n svc get pods
```

:white_check_mark: **Expect:** Ready endpoints, running pods, and a Service that half works.

**Why:** this is the same gap as [7.C3](19-7c3-delete-one-endpoint-rule.md), reached from a different direction. **Readiness is a statement about a process, not about a path.** `web` has no readiness probe, so it is Ready whatever the network does. Even with one, the kubelet probes from the pod's own node, so it would never cross the cross-node path that part 2 breaks. (Part 1 would also drop the replies to such a probe, because it drops all egress.)

## Takeaway

> One CRD, two Linux primitives: `netem` for loss, packet-filter rules for partition. Only the pod's netns tells you which, and only the target tells you how far it reaches.

## Write down

- [ ] The four-path table for both runs.
- [ ] The `tc -s qdisc show` output for part 1, with its drop counter.
- [ ] The `iptables-legacy -S` chains for part 2.
- [ ] One sentence on what a readiness probe would have to do differently to catch this. That sentence is most of the argument for a service mesh, which is [P9's](../../phases/09-service-mesh.md) opening, not this phase's.

## Clean up

Delete the chaos objects and the extra pod:

```sh
kubectl -n svc delete networkchaos --all
kubectl -n svc delete pod probe
ssh zain@10.10.10.131 'sudo nsenter -t <pid> -n tc qdisc show'     # default qdisc, no netem
kubectl -n svc exec deploy/web -- curl -s -m3 -o /dev/null -w '%{http_code}\n' http://web.svc/hostname
```

:white_check_mark: **Expect:** the default qdisc and `200`.

**Chaos Mesh stays installed**, because [7.C2](26-7c2-it-was-dns.md) needs it. The two-pod, one-per-node `web` stays too. **The topology stays.**

??? info "Resource notes"
    **Chaos Mesh is about [582 Mi](../../strands/chaos.md#install)**, and this is where the phase's steady state goes up. `pair` at 5.0GB plus `forge` at 1536MB is unchanged as a *guest* total. The control plane is tainted, so all of Chaos Mesh runs on the **worker** and spends its 582 Mi inside the worker's 2048MB. It is the first of three things this phase wants resident at once. [The index](README.md) sets out the order they arrive and leave in: Cilium at [lab 31](31-kube-proxy-replaced-by-map-lookups.md) is the third, and Chaos Mesh is uninstalled before it.
