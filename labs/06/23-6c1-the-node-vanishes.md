<a id="6c1-the-node-vanishes"></a>
# 6.C1 — Power off the machine and measure the two timers nobody notices until now

!!! abstract "At a glance"
    **You will learn:** hard node loss and a stopped kubelet look the same to the control plane. You get the same `Unknown`, the same reason and the same taints, at the same times. The control plane can't tell a dead machine from a dead process. What differs is the machine, and a second, slower timer: after five minutes the pods are marked for deletion and then stick in `Terminating`, because the only component that can confirm them is on the powered-off node.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. The worker is powered off mid-drill and brought back. [6.C2](22-6c2-the-kubelet-stops-the-pods-do-not.md) is the control for this experiment, so run it first or the comparison isn't available.

## Why this matters

This is [drill 6.C1](../../phases/06-kubelet-node.md#chaos). 6.C2 stopped a process and the containers kept running. Here the whole machine goes. Half of production node debugging is people assuming the cluster knows more than it does. This drill shows exactly what it knows, and when.

## Setup

### 1. Put a Deployment and a bare pod on the worker

[Chaos Mesh has no node-failure kind, and the fault here is the hypervisor](../../strands/chaos.md#cannot-express). Use a Deployment as in 6.C2, plus one bare pod with no controller, so you can watch a replacement happen and not happen side by side:

```sh
kubectl create ns c1
kubectl -n c1 create deployment web --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --replicas=2 -- /agnhost netexec --http-port=8080
kubectl -n c1 patch deployment web -p '{"spec":{"template":{"spec":{"nodeSelector":{"kubernetes.io/hostname":"pair-worker"}}}}}'
kubectl -n c1 run orphan --image=registry.k8s.io/pause:3.10 --overrides='{"spec":{"nodeName":"pair-worker"}}'
kubectl -n c1 get pods -o wide
```

:white_check_mark: **Expect:** two `web` pods and `orphan`, all `Running` on `pair-worker`.

## Steps

### 1. Start a clock and pull the power

From `hopper`:

```sh
ssh hopper
qm list | grep -i worker      # the vmid is the node's last octet
date +%T; qm stop <worker-vmid>
```

:white_check_mark: **Expect:** the VM shows `stopped` in `qm list`, and you have the wall-clock second.

### 2. Mark the moments as they happen

Keep the node off for **at least seven minutes**: the second timer needs five minutes after the first. Watch and timestamp:

```sh
kubectl get nodes -w -o custom-columns=NAME:.metadata.name,READY:'.status.conditions[?(@.type=="Ready")].status'
kubectl get node pair-worker -o jsonpath='{range .spec.taints[*]}{.key}:{.effect}{"\n"}{end}'
kubectl -n c1 get pods -o wide -w
kubectl -n c1 get pod orphan -o jsonpath='{.metadata.deletionTimestamp}{"\t"}{.status.phase}{"\n"}'
```

The moments to mark: node `Ready=Unknown`; the `unreachable` taints; the pods' `READY` going to `0/1`; the pods gaining a `deletionTimestamp`; replacement `web` pods appearing (and where they go).

:white_check_mark: **Expect:**

- About **50 seconds** after the stop (the default `--node-monitor-grace-period`, 50s since 1.32): `Ready=Unknown`, reason `NodeStatusUnknown`, exactly as in 6.C2.
- At the same time, two taints: `node.kubernetes.io/unreachable:NoSchedule` and `node.kubernetes.io/unreachable:NoExecute`. There's no `not-ready` taint; that one is for `Ready=False`, and nobody reported `False`.
- The node lifecycle controller marks every pod on the node `Ready=False`, so `READY` shows `0/1`.
- About **five minutes later**: every pod, `orphan` included, gains a `deletionTimestamp` and shows `Terminating`. It stays there.
- Two replacement `web` pods appear and stay `Pending`. Their `nodeSelector` names the vanished node, and it is tainted. Nobody replaces `orphan`.

**Why:** the first timer is the lease. Renewals stop for the same reason in both drills, so the control plane sees the same thing. The second timer is a toleration: the DefaultTolerationSeconds admission plugin gave every pod `unreachable:NoExecute` for `tolerationSeconds: 300`. When it runs out, the taint-eviction controller deletes the pod. Deleting only sets a `deletionTimestamp`. The kubelet must stop the containers and confirm, and that kubelet is powered off. The ReplicaSet doesn't wait for that confirmation: a pod with a `deletionTimestamp` no longer counts, so it creates replacements at once.

:warning: **If the pods never gain a `deletionTimestamp`,** you brought the node back too early. Count five minutes from the taint, not from the stop.

### 3. Bring the machine back and time the other direction

```sh
date +%T; qm start <worker-vmid>
kubectl -n c1 get pods -o wide -w
```

:white_check_mark: **Expect:** a fast, undramatic return. The kubelet starts, finds the pods marked for deletion, confirms them, and they disappear, `orphan` for good. The taints clear, `Ready=True`, and the `Pending` replacements schedule onto the worker.

**Why:** the stuck deletions unstick themselves. That's why forcing them (`--force --grace-period=0`) is so often the wrong reflex. It removes the API object while the container may still be running on a node you can't see. For a StatefulSet that matters most: it won't create a replacement while the old pod object exists, so a forced delete risks two pods with one identity. If the node is really gone for good, the supported route is the `node.kubernetes.io/out-of-service` taint (GA in 1.28), which lets the control plane clean up the pods and their volumes.

## Takeaway

> The control plane can't tell a dead machine from a dead process. It only knows it stopped hearing from the node, and it gives the pods five minutes before it acts.

## Write down

- [ ] The two timelines side by side, 6.C2 against 6.C1, with the divergence point marked and the timer named for each interval.
- [ ] What happened to `orphan` compared with the `web` pods, and why.
- [ ] The answer [the chaos table asks for](../../phases/06-kubelet-node.md#chaos): the detection latency, explained from the lease mechanism rather than measured and left unexplained.

## Clean up

```sh
kubectl delete ns c1
kubectl get nodes
kubectl -n chaos-mesh get pods -o wide
```

Confirm the worker is back `Ready` and every Chaos Mesh pod is `Running` again. They all live on the worker, so the drill took them down too, and any replacements sat `Pending` until it returned. **The topology stays.**

??? info "Resource notes"
    `qm stop` frees 2048MB for the duration, which is the wrong direction to be useful. The phase's ceiling was never the constraint here. What matters is that the control-plane guest keeps the API server, so you can watch the whole drill from `kubectl` on a cluster that is half dead. That's exactly the position you'd be in at work.
