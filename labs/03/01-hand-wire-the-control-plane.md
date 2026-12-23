<a id="hand-wire-the-control-plane"></a>
# A control plane with no installer under it

!!! abstract "At a glance"
    **You will build:** a serving cluster in which you started every binary and signed every certificate. You also build **the component-and-flag map**: each binary, the flags that connect it to its neighbours, and the cert that authenticates each hop. [The checklist requires the map](../../phases/03-api-machinery.md#checklist). The cluster is only where the map comes from.

    **Before you start:** no topology. You work in the browser-hosted iximiuz *Kubernetes the Very Hard Way* module, which costs the homelab nothing. You've seen [P1's flag table](../../phases/01-operate-shallow.md#m1-1), which put `local-up-cluster.sh` beside kubeadm. You've brought up three etcd members from `--initial-cluster` in [P2](../../phases/02-etcd.md), so the etcd half is typing, not learning.

## Why this matters

P1's flag table had two columns: `local-up-cluster.sh` and kubeadm. This lab is the third column, the flags nobody wrote down for you. The playground doesn't survive the session, so the result is the map, not the cluster. Write the map as you go, not afterwards. The next three labs, and much of this phase, build on it.

## Steps

### 1. Work the module end to end

Work the iximiuz module in its own environment. Don't skip the PKI section to get to the interesting part. The PKI *is* the part that [module 3.3](../../phases/03-api-machinery.md#m3-3) tests you on later.

:white_check_mark: **Expect:** a cluster where every binary and every cert is yours.

### 2. Keep a table with one row per hop

A hop is a client talking to a server. There are more hops than components. Start from this and fill it in as you go:

| Client | Server | Flag on the client that names the server | Flag on the server that trusts the client | Cert presented |
|---|---|---|---|---|
| `kube-apiserver` | etcd | `--etcd-servers` | | |
| `kube-controller-manager` | `kube-apiserver` | `--kubeconfig` | `--client-ca-file` | |
| `kube-scheduler` | `kube-apiserver` | | | |
| `kubelet` | `kube-apiserver` | | | |
| `kube-apiserver` | `kubelet` | `--kubelet-client-certificate` | `--client-ca-file` (kubelet's) | |
| `kube-proxy` | `kube-apiserver` | | | |

:white_check_mark: **Expect:** every cell filled by the time the cluster serves.

**Why:** the fifth row surprises people. **The apiserver is a client too**, and it needs its own cert to reach a kubelet. Nothing works until that direction is signed as well, and `kubectl logs` is the command that shows it's missing.

### 3. Record who signed each cert

Every time you generate a key or a CSR, write down *which CA signed it* and *what CN and O you gave it*.

:white_check_mark: **Expect:** a CA, CN and O for every cert in the table.

**Why:** `O=system:masters` and `O=system:nodes` aren't decoration. They are the whole authorisation story for those two credentials. [The Node authorizer](11-the-node-authorizer-graph.md) is where the second one comes back.

### 4. Exercise every hop

Once the cluster serves:

```sh
kubectl get --raw='/healthz?verbose'
kubectl get --raw='/livez?verbose'
kubectl get nodes
kubectl -n kube-system get pods
kubectl run probe --image=busybox --restart=Never -- sleep 3600
kubectl logs probe          # the fifth hop, exercised
```

:white_check_mark: **Expect:**

- `/healthz?verbose` prints one line per registered check. `etcd ok` is the one that fails first when `--etcd-servers` is wrong.
- A cluster can pass `kubectl get nodes` and still fail `kubectl logs`. That's the apiserver→kubelet hop, the one most hand-wiring guides get to last. If the apiserver checks the kubelet's serving cert (`--kubelet-certificate-authority`) and that cert came from another CA, you see `x509: certificate signed by unknown authority`. If the kubelet doesn't trust the apiserver's client cert, you see `Unauthorized`.

:warning: **If `kubectl get nodes` returns an empty list**, it's usually not a cert at all. The kubelet is running but has never registered. Read the kubelet's own log before you touch the apiserver.

## Takeaway

> A cluster is a set of hops, and each hop needs a flag on the client, a flag on the server, and a cert. The apiserver is a client on one of them.

## Write down

- [ ] The completed hop table.
- [ ] **The one flag whose purpose you couldn't state in a sentence.** [Lab 2](02-every-flag-located-in-source.md) is where you find it in the source. Starting from a flag you really couldn't explain is worth more than starting from one you could.

## Clean up

Nothing of yours exists in the homelab, and the playground expires on its own. No topology comes up in this lab or the next three. The first one is provisioned in [lab 18](18-the-webhook-the-apiserver-dials.md).

??? info "Resource notes"
    Zero. Nothing is provisioned. [`forge`](../../strands/lab-topologies.md#build-guest) is the only guest this module uses, and it holds the clone that [lab 2](02-every-flag-located-in-source.md) makes.
