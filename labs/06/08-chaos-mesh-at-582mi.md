<a id="chaos-mesh-at-582mi"></a>
# Install the injector once, and read every capability it asks for

!!! abstract "At a glance"
    **You will build:** Chaos Mesh running on `pair` inside a measured memory budget, and a table with one row per capability the daemon can hold. Each row names the fault class that needs it and the syscall or subsystem it reaches. **The table is the artifact, not the install.** Later phases (P7, P9, P10, P11 and P12) re-run this install as one line of setup; you read it once, here.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the `oom_score_adj` numbers from lab 7](07-oom-score-adj-from-the-formula.md), because [the next lab's](09-6c3-who-killed-the-pod.md) kill is judged against them. Replace `pair-cp` and `pair-worker` with your node names.

    **Keep it running:** Chaos Mesh stays for the rest of the phase.

## Why this matters

Chaos Mesh arrives after four phases of hand-driven failure, so it reads as a scripted wrapper over the [Linux primitives](../../strands/chaos.md#mechanisms) you met in P0, not as a magic fault box. Reading *why* the daemon needs each capability is a better privilege lesson than any policy exercise. And from [drill 6.C3](09-6c3-who-killed-the-pod.md) on, the worker's free memory is the instrument, so what the injector costs is a baseline you must know.

## Setup

### 1. Add the chart repository

```sh
helm repo add chaos-mesh https://charts.chaos-mesh.org
helm repo update
```

:white_check_mark: **Expect:** `"chaos-mesh" has been added`, then an update that includes it.

### 2. Install it, minimised and with limits

This is [the minimised install from the chaos strand](../../strands/chaos.md#install), verbatim, with the version pin and memory limits added. The strand says to set limits; this is the phase that chooses the numbers:

```sh
helm install chaos-mesh chaos-mesh/chaos-mesh -n chaos-mesh --create-namespace \
  --set controllerManager.replicaCount=1 \
  --set dashboard.create=false \
  --set dnsServer.create=true \
  --set chaosDaemon.runtime=containerd \
  --set chaosDaemon.socketPath=/run/containerd/containerd.sock \
  --version 2.8.2 \
  --set controllerManager.resources.limits.memory=256Mi \
  --set controllerManager.resources.requests.memory=192Mi \
  --set chaosDaemon.resources.limits.memory=100Mi \
  --set chaosDaemon.resources.requests.memory=64Mi \
  --set dnsServer.resources.limits.memory=128Mi \
  --set dnsServer.resources.requests.memory=96Mi
helm -n chaos-mesh list
```

:white_check_mark: **Expect:** `STATUS: deployed` and chart `chaos-mesh-2.8.2`.

**Why the runtime flags:** the chart still defaults to `docker` and `/var/run/docker.sock`. On containerd, every fault that touches the runtime fails without them.

Record the chart version. [P10](../../phases/10-security.md) deliberately installs an *older* one.

## Steps

### 1. Confirm the install is complete

```sh
kubectl -n chaos-mesh get pods -o wide
kubectl api-resources --api-group=chaos-mesh.org
```

:white_check_mark: **Expect:**

- One `chaos-controller-manager`, one `chaos-dns-server`, and one `chaos-daemon`, all on the worker. No dashboard.
- A list of chaos kinds (`PodChaos`, `StressChaos`, `NetworkChaos` and the rest).

**Why only one daemon:** the chart gives none of its pods a toleration, and kubeadm taints the control plane. So the DaemonSet runs only on the worker, and the controller and DNS server land there too. That is fine for this phase, because every fault targets the worker.

### 2. Read the daemon's privileges

Open [the mechanism table](../../strands/chaos.md#mechanisms) beside this output:

```sh
kubectl -n chaos-mesh get ds chaos-daemon \
  -o jsonpath='{.spec.template.spec.containers[0].securityContext}' | jq
kubectl -n chaos-mesh get ds chaos-daemon \
  -o jsonpath='{range .spec.template.spec.volumes[*]}{.name}{"\t"}{.hostPath.path}{"\n"}{end}'
kubectl -n chaos-mesh get ds chaos-daemon \
  -o jsonpath='{.spec.template.spec.hostPID}{"\n"}'
```

:white_check_mark: **Expect:**

- `{"privileged": true}`. The chart's default is privileged, so no capability list appears.
- Host paths for the runtime socket directory (`/run/containerd`), `/sys` and `/lib/modules`.
- `true` for `hostPID`.

**Why:** the daemon needs the host PID namespace to open `/proc/<pid>/ns/*` for its targets. A container that cannot see the target's PID cannot enter its namespaces. This is the phase's clearest example of a privilege that is not laziness.

### 3. Build the capability table

The capability set is what the chart grants when you turn `privileged` off: `SYS_PTRACE, NET_ADMIN, NET_RAW, MKNOD, SYS_CHROOT, SYS_ADMIN, KILL, IPC_LOCK` (see [the strand](../../strands/chaos.md#install)). Write one row per capability: which fault class stops working without it, and what it lets the daemon do that an ordinary container cannot.

:white_check_mark: **Expect:** an eight-row table. `SYS_PTRACE` and `SYS_ADMIN` each get a sentence; the rest get a phrase.

### 4. Measure what it actually costs

There is no metrics-server on this cluster, and [there won't be one until lab 25](25-the-stack-that-must-not-be-evicted.md). Read the kubelet's own cAdvisor endpoint instead:

```sh
for n in pair-cp pair-worker; do
  echo "== $n"
  kubectl get --raw "/api/v1/nodes/$n/proxy/metrics/cadvisor" \
    | grep '^container_memory_working_set_bytes{' | grep 'namespace="chaos-mesh"' | grep -v 'container=""' \
    | sed -E 's/.*container="([^"]+)".*\} ([^ ]+).*/\1 \2/' \
    | awk '{printf "%s %.0fMi\n", $1, $2/1048576; s+=$2} END {printf "total %.0fMi\n", s/1048576}'
done
```

:white_check_mark: **Expect:**

- Nothing for `pair-cp`. Three containers and a total for `pair-worker`.
- A total well *under* the 582Mi budget on an idle cluster, with the controller manager as the largest single consumer.

**Why:** the daemon is thin because its work happens in other processes' namespaces, not its own. The filter drops `container=""`, which is the pod-level total; keeping it would count everything twice. The `sed` takes the value, not the timestamp the cAdvisor endpoint adds after it.

### 5. Check whether `KernelChaos` is possible

Run [the kernel-config check from the strand](../../strands/chaos.md#verify-first) on the worker:

```sh
ssh zain@10.10.10.131 'grep CONFIG_BPF_KPROBE_OVERRIDE /boot/config-$(uname -r)'
```

:white_check_mark: **Expect:** one line, `=y` or `is not set`. Write it down once. It decides whether `KernelChaos` is available to you for the rest of the curriculum.

## Takeaway

> Every privilege `chaos-daemon` holds maps to a fault it injects. Read the privileges and you know how each fault works.

## Write down

- [ ] The capability table.
- [ ] The measured total against 582Mi, and the chart version.
- [ ] The `CONFIG_BPF_KPROBE_OVERRIDE` answer.

## Clean up

**Nothing.** Chaos Mesh stays for the rest of the phase. It is destroyed with the topology at [the capstone](29-the-capstone-trace.md), not uninstalled. Every later phase that needs it re-runs the strand's install block as one line of setup. **The topology stays.**

??? info "Resource notes"
    582Mi is the strand's budget. With the limits above, the ceiling is 256Mi + 100Mi + 128Mi = 484Mi on one node. Because the control plane is tainted, all of it comes out of the **worker's 2048MB**. That matters more here than anywhere else in the curriculum: from [drill 6.C3](09-6c3-who-killed-the-pod.md) on, the worker's remaining memory *is* the instrument, so the number you measure in step 4 is a baseline to subtract, not a footnote. `pair` at 5.0GB plus `forge` at 1536MB is 6.5GB against [the 9.5GB ceiling](../../strands/lab-topologies.md#ceiling). The injector runs inside the guests, not beside them.
