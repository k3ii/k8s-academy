<a id="one-pod-is-how-many-cri-calls"></a>
# Predict the CRI calls that start one pod, then count them

!!! abstract "At a glance"
    **You will learn:** starting one single-container pod takes a small, fixed sequence of CRI calls. You can write it down from the protobuf before you see it happen. `crictl` on a live node then accounts for every call, including one container you did not ask for.

    **Before you start:** [the inventory from lab 1](01-the-sub-managers-named.md), especially its `RuntimeService`/`ImageService` split and your one-line sandbox answer. You provision [`pair`](../../strands/lab-topologies.md#pair) in this lab.

    **Keep it running:** `pair` stays up until [the capstone](29-the-capstone-trace.md).

## Why this matters

The proto is far easier to read than the Go that consumes it, and it tells you what the kubelet *must* ask the runtime for. Counting the calls on a real node turns the sandbox from a mystery process into something you have seen. [Lab 3](03-relist-and-the-threshold-it-checks.md) then shows the loop that makes the same list calls about every pod, forever.

## Setup

### 1. Provision `pair`

Follow [the five steps](../../strands/lab-topologies.md#provision). Two nodes, not three: [the phase is DaemonSet-heavy](../../phases/06-kubelet-node.md) (Chaos Mesh's daemon, node-exporter and kube-proxy cost once per node), and two is the smallest cluster that still has a worker to pressure while the control plane watches.

:white_check_mark: **Expect:** both nodes `Ready` in `kubectl get nodes`.

### 2. Confirm the runtime and the cgroup version

Every later lab in this phase assumes both:

```sh
ssh zain@10.10.10.131 'sudo crictl version; stat -fc %T /sys/fs/cgroup; sudo cat /etc/containerd/config.toml | grep -i SystemdCgroup'
```

:white_check_mark: **Expect:** containerd as the runtime, `cgroup2fs` from `stat`, and `SystemdCgroup = true`.

:warning: **If `stat` says `tmpfs`,** the node is on cgroup v1 and [module 6.4](../../phases/06-kubelet-node.md#m6-4) does not apply to it.

## Steps

### 1. Predict the sequence from the proto

**Before touching the node**, list the runtime's RPCs (item 3):

```sh
sed -n '/service RuntimeService/,/^}/p' ~/src/kubernetes/staging/src/k8s.io/cri-api/pkg/apis/runtime/v1/api.proto | grep '  rpc'
```

From the RPC names alone, write the ordered calls the kubelet makes to go from "a pod is bound to me" to "the container is running". Include the image path.

:white_check_mark: **Expect:** a written list of six to eight calls, with a number you commit to.

### 2. Watch it happen

In one session, follow the worker's kubelet:

```sh
ssh zain@10.10.10.131 'sudo journalctl -u kubelet -f -o cat'
```

From the Mac, check the image list, then start one pod:

```sh
ssh zain@10.10.10.131 'sudo crictl images'
kubectl create ns node-lab
kubectl -n node-lab run probe --image=registry.k8s.io/pause:3.10 --restart=Never
```

:white_check_mark: **Expect:** `probe` `Running` on the worker, and a few kubelet log lines about it. The log does not name every CRI call, which is why the next step asks the node directly.

### 3. Account for the sandbox from the node's own view

```sh
ssh zain@10.10.10.131 'sudo crictl pods --name probe -o json | jq ".items[].id"'
ssh zain@10.10.10.131 'sudo crictl ps -a --pod <pod-id>'
ssh zain@10.10.10.131 'sudo crictl inspectp <pod-id> | jq ".info.pid, .status.linux.namespaces"'
ssh zain@10.10.10.131 'sudo ps -o pid=,comm=,args= -p $(sudo crictl inspectp <pod-id> | jq -r .info.pid)'
```

:white_check_mark: **Expect:** one pod sandbox holding one application container, and a sandbox process that is `pause`, sleeping.

**Why:** `RunPodSandbox` comes before `CreateContainer`. The sandbox is created *and started* before any application container exists, because there is nothing to attach a network namespace to until it runs. People forget this more than any other call. The `pause` process does nothing but hold the namespaces open. Kill it and the pod loses its whole network identity.

### 4. Find the shared namespaces

`crictl inspect` the application container. Compare its `pid` and namespace paths with the sandbox's.

:white_check_mark: **Expect:** a list of which namespaces the container shares with the sandbox, and which are its own.

### 5. Check whether `PullImage` ran

```sh
ssh zain@10.10.10.131 'sudo crictl images'
```

Compare with the list from step 2.

:white_check_mark: **Expect:** an answer to "was `PullImage` called at all, and what decided that?"

**Why:** `PullImage` depends on `imagePullPolicy` and on whether the image was already in `crictl images`. That is why the same pod can start in under a second on one node and take several seconds on another.

## Takeaway

> A pod starts with a sandbox, not with your container: `RunPodSandbox` first, then pull, create and start for each container.

[The capstone](29-the-capstone-trace.md) starts from the other end of the same lifecycle.

## Write down

- [ ] Your predicted sequence beside the observed one, and the diff between them.
- [ ] The corrected one-line answer to "what is the sandbox for". It is now evidence, not a paraphrase.

## Clean up

```sh
kubectl delete ns node-lab
```

**The topology stays.** Every remaining lab in this phase runs on it.

??? info "Resource notes"
    `pair` is 5.0GB. [`forge`](../../strands/lab-topologies.md#build-guest) stays at its normal 1536MB all phase, because nothing is compiled here ([the phase has no build artifact](../../phases/06-kubelet-node.md)). The steady state is **6.5GB against the [9.5GB ceiling](../../strands/lab-topologies.md#ceiling), 3.0GB of margin**. That margin is not spare. [The Chaos Mesh install](08-chaos-mesh-at-582mi.md) and [the monitoring stack](25-the-stack-that-must-not-be-evicted.md) spend it *inside* the guests, where a 2048MB worker has far less than 3.0GB free.
