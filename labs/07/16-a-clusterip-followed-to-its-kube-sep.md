<a id="a-clusterip-followed-to-its-kube-sep"></a>
# One ClusterIP, followed through four chains to a DNAT, and the chain name that is a hash of the key

!!! abstract "At a glance"
    **You will build:** a hop-by-hop path from `KUBE-SERVICES` to a `DNAT --to-destination <pod>:<port>` for one Service on this cluster. Every hop is quoted from a live `iptables-save`, the endpoint is confirmed against `discovery/v1`, and the DNAT site is cited as `file:line` in `pkg/proxy/iptables/proxier.go`. **This is the second of [P6's three owed citations](../../phases/06-kubelet-node.md#capstone)**, for the iptables backend. [Lab 17](17-the-same-service-as-a-verdict-map.md) does the nftables one.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. Read the rules on the **worker `.131`**, where your CNI plugin put the pods, so the DNAT targets and the pod addresses are in the subnet you allocated. You need [lab 14](14-the-model-files-before-the-machine.md), whose service-port key turns out to be visible in the rule dump, and [lab 4](04-eleven-kilobytes-of-endpointslice.md) for the endpoint the DNAT has to match.

    **Keep it running:** the `svc` namespace and its Service, and the rule dump saved in step 5. [Labs 17](17-the-same-service-as-a-verdict-map.md), [18](18-the-tracker-between-two-syncs.md) and [19](19-7c3-delete-one-endpoint-rule.md) all use them.

## Why this matters

Every ClusterIP on this cluster is a handful of iptables rules on every node. Following one of them by hand turns "kube-proxy programs the rules" into four lines you can quote, and shows you why the iptables backend scales the way it does.

## Setup

### 1. Confirm the backend and make a Service

Confirm the backend before reading rules for it. Give the Service enough endpoints that the load-balancing hop has something to choose between:

```sh
kubectl -n kube-system get cm kube-proxy -o jsonpath='{.data.config\.conf}' | grep -E '^ *mode:'
kubectl -n kube-system get ds kube-proxy -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'
kubectl create ns svc
kubectl -n svc create deployment web --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --replicas=3 -- /agnhost netexec --http-port=8080
kubectl -n svc expose deployment web --port=80 --target-port=8080
kubectl -n svc get svc web -o jsonpath='{.spec.clusterIP}{"\n"}'
kubectl -n svc get endpointslice -o json | jq -r '.items[].endpoints[].addresses[0]'
```

:white_check_mark: **Expect:** `mode: ""` or `mode: iptables` (empty means iptables on Linux), a ClusterIP, and three endpoint addresses in `10.98.0.0/24`.

## Steps

### 1. Read `syncProxyRules`, and nothing else in that file

`pkg/proxy/iptables/proxier.go` is about 66 KB. The function is the phase's assignment and the rest is not. Find four things, in this order, because it is the order the function writes them in:

| Find | Because |
|---|---|
| the helper that computes a `KUBE-SVC-*` chain name | it is a hash of [lab 14's](14-the-model-files-before-the-machine.md) service-port key, which makes the dump readable rather than opaque |
| the helper that computes a `KUBE-SEP-*` chain name | same, for an endpoint |
| where the `DNAT` rule is written | **this is the citation** |
| where `KUBE-MARK-MASQ` is written, and the condition | it is written in two places with two different conditions, and neither is "every packet" |

:white_check_mark: **Expect:** four `file:line` citations. The two `KUBE-MARK-MASQ` sites are:

- in the service chain, for traffic to the ClusterIP from a source **outside the cluster CIDR**;
- in the endpoint chain, for traffic **from the endpoint's own address**: a pod reaching itself through its own Service (hairpin).

### 2. Follow the Service, one `grep` per hop, on the node

Never read the whole dump. Use four greps in order:

```sh
ssh zain@10.10.10.131
sudo -i
CIP=<the ClusterIP>
iptables-save -t nat > /tmp/nat.rules; wc -l /tmp/nat.rules
grep -- "-d $CIP/32" /tmp/nat.rules                      # hop 1: KUBE-SERVICES -> KUBE-SVC-xxxx
SVC=$(grep -- "-d $CIP/32" /tmp/nat.rules | grep -o 'KUBE-SVC-[A-Z0-9]*' | head -1)
grep -- "-A $SVC " /tmp/nat.rules                        # hop 2: the choice between endpoints
SEP=$(grep -- "-A $SVC " /tmp/nat.rules | grep -o 'KUBE-SEP-[A-Z0-9]*' | head -1)
grep -- "-A $SEP " /tmp/nat.rules                        # hop 3: mark-masq, then hop 4: DNAT
```

:white_check_mark: **Expect:**

- hop 2 starts with a `KUBE-MARK-MASQ` rule matching `! -s 10.244.0.0/16` (the cluster CIDR), then holds three jump rules for three endpoints. The first two carry `-m statistic --mode random --probability`, and the **last one carries no probability at all**.
- hop 3 has a `-s <endpoint IP> -j KUBE-MARK-MASQ` rule, then hop 4's `DNAT --to-destination`, which is one of the addresses `jq` printed, in **your** CNI's subnet.

**Why:** the probabilities are `1/3`, `1/2`, then unconditional. That is not a rounding shortcut. It is the only way to make a chain of independent probabilistic jumps sum to exactly 1. Work the arithmetic out and check it against the dump: it is the most commonly misread three lines in Kubernetes networking.

The masquerade condition is about the **cluster CIDR**, not about "pods" in general. Flannel's pods are inside `10.244.0.0/16`, so their Service traffic keeps its source IP. Your pods are in `10.98.0.0/24`, outside it, so kube-proxy treats them as off-cluster and masquerades their Service traffic too.

### 3. Count the chains

Prove the chain name is the key, rather than being told:

```sh
grep -c '^:KUBE-SVC-' /tmp/nat.rules; grep -c '^:KUBE-SEP-' /tmp/nat.rules
kubectl -n svc get svc web -o jsonpath='{.spec.ports[0].name}{"\n"}'   # empty for a single unnamed port
```

:white_check_mark: **Expect:** **one `KUBE-SVC-*` chain per service port plus one `KUBE-SEP-*` chain per endpoint**, on every node.

**Why:** those two counts are the argument of [KEP-3866](../../strands/source-reading.md#area-5-networking) in two numbers. Scale them to a thousand services and you have the scaling account KEP-3866 opens with.

### 4. Check that the hashes have two scopes

This follows from the chain-name reading and is two commands. Delete the Service and re-create it identically, then delete one **pod**:

```sh
kubectl -n svc delete svc web; kubectl -n svc expose deployment web --port=80 --target-port=8080
kubectl -n svc delete pod <one web pod>
```

Re-run the step 2 greps after each, with the new ClusterIP the second time.

:white_check_mark: **Expect:**

- after re-creating the Service, the `KUBE-SVC-*` chain name comes back **the same**, because the hash is over the service-port key, not the object's UID;
- after deleting a pod, the `KUBE-SVC-*` name is unchanged and one `KUBE-SEP-*` name is new, because that hash includes the endpoint's address.

**Why:** two hashes, two scopes. It is the difference between a rule set that churns on every rollout and one that mostly doesn't.

### 5. Save the dump

[Lab 17](17-the-same-service-as-a-verdict-map.md) compares against it and [lab 19](19-7c3-delete-one-endpoint-rule.md) breaks one of these chains by hand. Take a fresh dump if you did step 4:

```sh
iptables-save -t nat > /tmp/nat.rules
cp /tmp/nat.rules /root/nat-iptables-mode.rules
```

:white_check_mark: **Expect:** `/root/nat-iptables-mode.rules` on `.131`.

## Verify from outside

Prove the path carries traffic and that the load balancing is real:

```sh
kubectl -n svc run c --rm -it --restart=Never --image=registry.k8s.io/e2e-test-images/agnhost:2.47 -- \
  sh -c 'for i in $(seq 1 30); do curl -s http://web.svc/hostname; echo; done' | sort | uniq -c
```

:white_check_mark: **Expect:** three pod names, roughly ten each.

:warning: **If it is 30/0/0,** the statistic rules were read wrong or one endpoint is not `Ready`. Either way, the EndpointSlice says which.

## Takeaway

> A ClusterIP in iptables mode is a hash-named chain per service port, a hash-named chain per endpoint, and a DNAT at the end; the number of chains grows with both.

## Write down

- [ ] The four hops, quoted verbatim.
- [ ] The probability arithmetic.
- [ ] The DNAT `file:line`, with the commit.
- [ ] One sentence for P6: *`syncProxyRules` reprograms the rules*, now with a backend named and a line number under it.

## Clean up

Keep the namespace and the Service: [labs 17](17-the-same-service-as-a-verdict-map.md), [18](18-the-tracker-between-two-syncs.md) and [19](19-7c3-delete-one-endpoint-rule.md) all drive it. **Don't delete `/root/nat-iptables-mode.rules`.** **The topology stays.**

??? info "Resource notes"
    Three `agnhost` pods, about 45 MiB. No change to the phase's 6.5GB.
