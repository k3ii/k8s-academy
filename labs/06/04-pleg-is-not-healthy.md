<a id="pleg-is-not-healthy"></a>
# Produce the error everybody has seen and nobody has caused on purpose

!!! abstract "At a glance"
    **You will learn:** stop containerd and the worker goes `NotReady` on one deadline, then reports `PLEG is not healthy` on a second, later one. You can predict both from constants in the source. Every container already running keeps running.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the threshold you cited in lab 3](03-relist-and-the-threshold-it-checks.md), written down. The break happens on the worker `.131`; the control plane keeps working, so you watch from the Mac. Replace `pair-worker` with your worker's node name.

## Why this matters

This lab is worth nothing without the number from [lab 3](03-relist-and-the-threshold-it-checks.md), because the result is "it appeared when the constant said it would". It also teaches the phase's first diagnostic reflex: the PLEG message names the *observer*, not the thing that broke. [Lab 5](05-what-the-node-actually-runs-for-pleg.md) uses this failure to argue why relist is never removed.

## Setup

### 1. Put a pod on the worker to watch survive

```sh
kubectl create ns pleg-break
kubectl -n pleg-break run survivor --image=registry.k8s.io/pause:3.10 \
  --overrides='{"spec":{"nodeName":"pair-worker"}}' --restart=Never
date -u +%T
```

:white_check_mark: **Expect:** `survivor` `Running` on the worker, and the wall-clock time noted.

## Steps

### 1. Predict two deadlines

The kubelet checks the runtime two ways. A status call runs every 5 seconds, and the node is marked down when it has not succeeded for `maxWaitForContainerRuntime`. PLEG fails when relist has not completed for the threshold you cited. Find the first constant:

```sh
grep -n 'maxWaitForContainerRuntime' ~/src/kubernetes/pkg/kubelet/kubelet.go
```

Write down when the node will go `NotReady`, when `PLEG is not healthy` will appear, and what happens to `survivor`.

:white_check_mark: **Expect:** three written predictions. The constant is `30 * time.Second`.

### 2. Stop the runtime, not the kubelet

```sh
ssh zain@10.10.10.131 'sudo systemctl stop containerd'
ssh zain@10.10.10.131 'sudo systemctl is-active kubelet containerd'
```

:white_check_mark: **Expect:** `active` then `inactive`. The kubelet keeps running.

:warning: **Finish within about four minutes.** Once the node is `NotReady`, the node controller taints it, and pods tolerate that taint for 300 seconds by default. Wait longer and `survivor` is evicted, which muddles the result.

### 3. Watch the node and time it

```sh
kubectl get nodes -w
```

:white_check_mark: **Expect:** the worker goes `NotReady` about 30 to 45 seconds after the stop.

### 4. Take the message verbatim, twice

Read it as soon as the node is `NotReady`, and again just after the 3-minute mark:

```sh
kubectl get node pair-worker -o jsonpath='{.status.conditions[?(@.type=="Ready")].message}{"\n"}'
```

:white_check_mark: **Expect:**

- First: `container runtime is down`.
- After 3 minutes: the same, plus `PLEG is not healthy: pleg was last seen active 3m…s ago; threshold is 3m0s`.

**Why:** the runtime status check trips first, on its 30-second deadline. PLEG trips only when its own 3-minute threshold passes. The PLEG message names a duration and the kubelet's own loop, not containerd. In real incidents the runtime is often hung rather than stopped, so the status check can pass while relist stalls, and the PLEG line is all you get. It sends people to read kubelet source when the answer is `systemctl status containerd`.

### 5. Ask the node what is still true

```sh
ssh zain@10.10.10.131 'ps -o pid=,comm= -C pause | head; sudo crictl ps 2>&1 | head -3'
```

:white_check_mark: **Expect:** `ps` still shows the `pause` processes. `crictl ps` fails to connect.

**Why:** nothing killed the containers. With containerd gone nobody *supervises* them, but each one is still a running process in its namespaces, kept alive by its shim.

### 6. Read the kubelet log for the window

This is the only place the relist failure itself is visible:

```sh
ssh zain@10.10.10.131 'sudo journalctl -u kubelet --since "-6 min" | grep -iE "pleg|relist|not healthy|runtime" | tail -30'
```

:white_check_mark: **Expect:** repeated relist errors, and `Skipping pod synchronization` lines whose error lists `container runtime is down` and, later, `PLEG is not healthy`.

### 7. Recover, and time it

```sh
ssh zain@10.10.10.131 'sudo systemctl start containerd'
kubectl get nodes -w
```

:white_check_mark: **Expect:** the worker `Ready` again within seconds.

**Why:** recovery is not symmetrical with failure. One successful status call and one successful relist clear both errors. The reason is in the same `Healthy()` you read: it only looks at the last successful relist.

## Takeaway

> `PLEG is not healthy` names the observer, not the cause. The first command to run is `systemctl status containerd`.

## Write down

- [ ] The predicted and observed times for `NotReady` and for the PLEG message.
- [ ] Both verbatim messages.
- [ ] One line for the phase's forensic checklist: given `PLEG is not healthy`, the first command to run on the node. [Objective 4's forensics](../../phases/06-kubelet-node.md#objectives) is built from this kind of reflex.

## Clean up

Confirm the worker is healthy before you delete anything:

```sh
ssh zain@10.10.10.131 'systemctl is-active containerd kubelet'
kubectl get nodes
kubectl delete ns pleg-break
```

You want `active active` and the worker `Ready`. **The topology stays.** A node left `NotReady` here causes a phase's worth of confusing results later.

??? info "Resource notes"
    Nothing is added. A stopped containerd *frees* memory on the worker while it is down. If you ever use this drill to make room, you are hiding a resource problem behind a broken node.
