<a id="the-same-service-as-a-verdict-map"></a>
# The same Service, same endpoints, one map lookup: switch the backend and diff the two dumps

!!! abstract "At a glance"
    **You will build:** the same ClusterIP traced a second time, in nftables. Plus the two dumps' sizes measured against each other, and a written statement of **the structural reason nftables scales where a chain per service does not**. That is [a checklist claim](../../phases/07-networking.md#checklist), and it has to be a mechanism, not an adjective. You also cite `syncProxyRules` in `pkg/proxy/nftables/proxier.go`, which completes [lab 16's](16-a-clusterip-followed-to-its-kube-sep.md) citation across both backends.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [lab 16](16-a-clusterip-followed-to-its-kube-sep.md) entirely: the same namespace, the same Service, the same three pods, and the dump saved at `/root/nat-iptables-mode.rules`. Changing the workload as well as the backend would make the comparison worthless. The switch is cluster-wide, because kube-proxy is a DaemonSet, so both nodes change. That is worth noticing in itself: **there is no per-node backend.**

    **Keep it running:** the nftables backend, the `svc` namespace, and both dumps on `.131`.

## Why this matters

KEP-3866 exists because the iptables backend gets slower as the cluster grows. Reading the same Service in both backends, side by side, shows you exactly which two things changed, and neither is the DNAT.

## Steps

### 1. Read `syncProxyRules` in the nftables backend, only

Keep [lab 16's](16-a-clusterip-followed-to-its-kube-sep.md) notes open beside it. Answer three questions:

| Find | Because |
|---|---|
| what is written **once per sync** versus **once per service port** | in the iptables backend, almost everything was per service port |
| the map (or maps) a ClusterIP is looked up in | this is the structural answer |
| how the backend applies an update: the whole ruleset, or a delta | this is the *other* structural answer, and it is the one people miss |

:white_check_mark: **Expect:** three answers with `file:line`, including the `service-ips` map and the `cluster-ips` set.

### 2. Switch the backend

One field, and a rollout:

```sh
kubectl -n kube-system get cm kube-proxy -o jsonpath='{.data.config\.conf}' > /tmp/kp.conf
sed -i 's/^\( *mode:\).*/\1 "nftables"/' /tmp/kp.conf
kubectl -n kube-system create cm kube-proxy --from-file=config.conf=/tmp/kp.conf \
  --from-file=kubeconfig.conf=<(kubectl -n kube-system get cm kube-proxy -o jsonpath='{.data.kubeconfig\.conf}') \
  --dry-run=client -o yaml | kubectl apply -f -
kubectl -n kube-system rollout restart ds kube-proxy
kubectl -n kube-system rollout status ds kube-proxy
kubectl -n kube-system logs -l k8s-app=kube-proxy --tail=20 | grep -iE 'nftables|cleanup|mode'
```

:white_check_mark: **Expect:** the rollout completes on both nodes, and the logs name the nftables proxier.

### 3. Check the cleanup first

It is the first observable and it is easy to miss. On startup, kube-proxy removes the other backend's rules, so the chains you read in lab 16 should be gone:

```sh
ssh zain@10.10.10.131
sudo -i
iptables-save -t nat | grep -cE '^:KUBE-(SVC|SEP)-'
nft list tables
nft list table ip kube-proxy > /tmp/kp.nft; wc -l /tmp/kp.nft /root/nat-iptables-mode.rules
```

:white_check_mark: **Expect:** `0` service and endpoint chains, a `table ip kube-proxy` (and `ip6`) in the list, and two line counts.

**Why:** count only `KUBE-SVC-` and `KUBE-SEP-`. The kubelet keeps a few `KUBE-` chains of its own, such as `KUBE-KUBELET-CANARY`, which survive the switch.

### 4. Follow the same ClusterIP again

This time it is two greps, not four:

```sh
CIP=<the same ClusterIP>
grep -n "$CIP" /tmp/kp.nft
grep -n -A8 'chain service-' /tmp/kp.nft | grep -B2 -A6 'numgen\|dnat'
```

:white_check_mark: **Expect:**

- the ClusterIP in three places: an element of the `cluster-ips` set, an element of the `service-ips` map (`<CIP> . tcp . 80 : goto service-<hash>-svc/web/tcp/`), and the service chain's masquerade rule;
- the per-service chain selecting an endpoint with a single `numgen random mod 3 vmap`, not a ladder of probabilistic jumps;
- the DNAT itself looking almost identical to the iptables one, because it is the same operation.

**Why:** **what changed is the dispatch, not the translation.** Write both structural answers as separate claims. The checklist claim is only correct if it names both:

1. **Lookup.** A ClusterIP is a key in a map, so the cost of deciding *which* service a packet is for does not grow with the number of services. In the iptables backend, `KUBE-SERVICES` is a list of `-d <clusterIP>` rules traversed in order, so it does.
2. **Update.** nftables adds and removes individual map elements. The iptables backend skips rewriting service chains that didn't change, but it still rewrites `KUBE-SERVICES`, one rule per service port, on every sync, and `iptables-restore` replaces the table as a unit. So iptables sync time still grows with total cluster size, not with the size of the change.

The second is the more expensive one in practice, and it is the one the line counts show. Compare `wc -l` on the two dumps, then compare what each backend would have to *write* to add one endpoint.

### 5. Save the dump

Keep both dumps on `.131`. [Lab 31](31-kube-proxy-replaced-by-map-lookups.md) uses them:

```sh
cp /tmp/kp.nft /root/kp-nftables-mode.nft; ls -l /root/*.rules /root/*.nft
```

:white_check_mark: **Expect:** `/root/nat-iptables-mode.rules` and `/root/kp-nftables-mode.nft` both listed.

## Verify from outside

The Service must still balance across three pods. Otherwise the comparison is between a working ruleset and a broken one:

```sh
kubectl -n svc run c --rm -it --restart=Never --image=registry.k8s.io/e2e-test-images/agnhost:2.47 -- \
  sh -c 'for i in $(seq 1 30); do curl -s http://web.svc/hostname; echo; done' | sort | uniq -c
```

:white_check_mark: **Expect:** three pod names, roughly ten each, as in lab 16.

**Why:** `numgen random mod n` is one uniform draw. The probabilistic ladder is a sequence of independent draws that is uniform only if every probability is exactly right. Both are correct, but only one is obviously correct by construction. Thirty requests can't tell the two apart, so don't read anything into a small difference.

## Takeaway

> nftables doesn't translate differently; it dispatches differently. A ClusterIP is one map element, looked up in one step and changed in one step.

## Write down

- [ ] The ClusterIP's map element and per-service chain, quoted verbatim.
- [ ] The two line counts.
- [ ] The two structural reasons, as separate numbered claims.
- [ ] The `nftables/proxier.go` `file:line` for its DNAT site, with the commit. That gives [trace #2's far half](../../strands/source-reading.md#trace-pod-dies) a `syncProxyRules` citation in both backends. [Lab 18](18-the-tracker-between-two-syncs.md) cites the hop before it.
- [ ] One line from [KEP-5343](../../strands/source-reading.md#area-5-networking): what is the stated blocker on making this the default, given that it is GA?

## Clean up

**Stay on nftables** for the rest of the phase. It is the backend [KEP-5343](../../strands/source-reading.md#area-5-networking) is making the default, [lab 19](19-7c3-delete-one-endpoint-rule.md)'s drill is more interesting against a map than a chain, and switching back and forth costs a rollout each time for nothing. Keep both dumps on `.131` (step 5) and the `svc` namespace. **The topology stays.**

??? info "Resource notes"
    No new workload. A DaemonSet restart on two nodes.
