<a id="dns-from-a-pod"></a>
# Why a one-label name resolves and a two-label name does not

!!! abstract "At a glance"
    **You will learn:** to predict how many DNS queries a name produces from inside a pod, and to explain the count from `/etc/resolv.conf` alone. That includes the case where a public name takes five queries.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up, with the `web` Service.

## Why this matters

Inside a pod, a short name like `web` just works. That convenience has a price, and every external name pays it. Three lines of `/etc/resolv.conf` explain both. They also explain the most common "DNS is slow in Kubernetes" report.

## Steps

### 1. Read the file that decides everything

Start a long-running `probe` pod, then read its resolver config:

```sh
kubectl run probe --image=busybox --restart=Never -- sleep 3600
kubectl exec -it probe -- cat /etc/resolv.conf
```

Three lines matter: `nameserver`, `search` and `options ndots:5`. Write down what you think each one does, before you test anything.

:white_check_mark: **Expect:** a `nameserver` line, a `search` line with several cluster suffixes, and `options ndots:5`.

### 2. Predict, then measure, the query count

Predict the number of queries for each name:

- `web`
- `web.default`
- `web.default.svc.cluster.local`
- `web.default.svc.cluster.local.` (note the trailing dot)
- `github.com`

Measure by watching CoreDNS, not by trusting the client:

```sh
kubectl -n kube-system logs -l k8s-app=kube-dns -f --prefix
```

Then resolve each name from `probe`.

:warning: **If no queries show up**, enable the `log` plugin in the CoreDNS ConfigMap first.

:white_check_mark: **Expect:**

- `web` costs one query only if you're lucky about the ordering.
- `github.com` costs four failures before the fifth query succeeds.
- The trailing-dot name skips the search list completely.

**Why:** with `ndots:5`, any name with fewer than five dots is tried against each `search` suffix *first*. That's not a misconfiguration. It's the price of making `web` work. The trailing dot makes a name fully qualified. It's the cheapest fix there is, and nobody uses it.

### 3. Compare headless and pod-specific answers

Resolve the headless-Service form and a pod-specific name. Compare them with what the ClusterIP form returned.

:white_check_mark: **Expect:** one form returns a single address that belongs to no pod. The other returns several addresses that do belong to pods.

### 4. Lower `ndots` on one pod

Set `dnsConfig.options` on a pod with `ndots: 1`:

```yaml
dnsConfig:
  options:
    - {name: ndots, value: "1"}
```

Repeat the step 2 measurement for `github.com`.

:white_check_mark: **Expect:** the count changes, and one number is the reason.

### 5. Break DNS two ways

Diagnose each break from inside the pod only.

First, scale CoreDNS to zero. Note its replica count before you do:

```sh
kubectl -n kube-system get deploy/coredns
kubectl -n kube-system scale deploy/coredns --replicas=0
```

Restore it. Then point a pod at a `nameserver` that doesn't answer, using `dnsPolicy: None`.

:white_check_mark: **Expect:** the two symptoms look different from inside the pod. Telling them apart is the useful part.

## Takeaway

> With `ndots:5`, a name with fewer than five dots walks the search list first. A trailing dot skips it.

## Write down

- [ ] The query-count table for the five names, with one sentence explaining `ndots`.
- [ ] The two failure signatures from step 5.

## Clean up

Restore CoreDNS to the replica count you noted in step 5. Revert the ConfigMap if you enabled logging. Delete the probe pods. The topology stays up.
