<a id="static-pod-flags-vs-local-up"></a>
# Two control planes, one flag list

!!! abstract "At a glance"
    **You will learn:** you can put the flags of `local-up-cluster.sh` next to `kubeadm`'s static-pod flags and explain every difference. Each one is either *a development shortcut* or *a production requirement*. Nothing is left over.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up. Answer [module 1.1's `local-up-cluster.sh` question](../../phases/01-operate-shallow.md#m1-1) first. It asks for each binary's flag list, produced from [the source](../../strands/source-reading.md#area-0-foundational). That list is the left-hand column of the table you're about to build.

## Why this matters

The two control planes run the same programs with different flags. Lining them up shows you what production adds and what development leaves out. Most of the gap is security. About a third of these flags come back in [Phase 3](../../phases/03-api-machinery.md). You only **read** `local-up-cluster.sh` here. You don't run it: it needs a built tree, and it wouldn't fit next to the cluster anyway.

## Steps

### 1. Pull the arguments out of the static-pod manifests

On `.130`:

```sh
sudo grep -A40 'command:' /etc/kubernetes/manifests/kube-apiserver.yaml
sudo awk '/- --/{print $2}' /etc/kubernetes/manifests/kube-controller-manager.yaml
sudo awk '/- --/{print $2}' /etc/kubernetes/manifests/kube-scheduler.yaml
```

:white_check_mark: **Expect:** three flag lists. The apiserver's is by far the longest.

### 2. Build one table per binary

Use three columns: **flag · `local-up-cluster.sh` · `kubeadm`**. Mark each row `both`, `dev-only` or `kubeadm-only`.

:white_check_mark: **Expect:**

- The apiserver diff is the big one, and it's almost all about security.
- The scheduler diff is nearly empty.

**Why:** the scheduler is the same program in both control planes, and the near-empty diff says so honestly.

### 3. Explain each `kubeadm-only` row in one word

:white_check_mark: **Expect:** nearly every row falls into one of four buckets: TLS, authentication, authorisation, and the aggregation layer.

**Why:** the fourth bucket is why [the map](02-what-kubeadm-generated.md) found a third CA.

The controller-manager's extra flags mostly answer two questions: which controllers run, and what signs what? Look for `--controllers`, `--cluster-signing-cert-file` and `--use-service-account-credentials`.

### 4. Explain each `dev-only` row

For each one, say what the flag turned *off*. Spend some time on `--authorization-mode=AlwaysAllow`.

:white_check_mark: **Expect:** a control plane with no authoriser is still a working control plane.

**Why:** that tells you how large a part of Kubernetes RBAC really is.

### 5. Read the values, not just the names

A `both` row can still hide a difference. Start with `--etcd-servers` on the apiserver and `--allocate-node-cidrs` on the controller-manager.

:white_check_mark: **Expect:**

- `--etcd-servers` is `both`. `local-up-cluster.sh` points it at `http://` etcd. `kubeadm` points it at `https://127.0.0.1:2379` and adds `--etcd-cafile`, `--etcd-certfile` and `--etcd-keyfile`.
- `--allocate-node-cidrs=true` is `kubeadm-only`, next to `--cluster-cidr=10.244.0.0/16`. You can connect both back to `--pod-network-cidr` from [lab 1](01-provision-and-kubeadm-init.md).

**Why:** `kubeadm` writes those two flags only because you passed `--pod-network-cidr`. Leave it out and they're gone, and no node gets a `podCIDR`.

### 6. Read the rest of the manifests

The manifests also carry `hostNetwork: true`, `priorityClassName: system-node-critical`, and volume mounts of `/etc/kubernetes/pki` straight off the host.

:white_check_mark: **Expect:** you can say what each one implies.

**Why:** each tells you how early in boot these pods must be able to start.

## Takeaway

> The scheduler is the same program in both control planes. The difference between them is almost all security.

## Write down

- [ ] The three tables.
- [ ] One sentence naming the single flag whose absence would most quickly turn this cluster into the `local-up-cluster.sh` cluster.

## Clean up

Nothing was created. **Keep the topology up.**
