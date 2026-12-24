<a id="where-the-ram-went"></a>
# Account for every megabyte between 2048MB of RAM and what a pod may request

!!! abstract "At a glance"
    **You will build:** a five-line subtraction for the worker `.131`. It starts at the guest's physical memory and ends at `status.allocatable.memory`, with each term named and sourced. Then you change one setting and do the arithmetic again, which proves the formula rather than fitting it.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. The worker's 2048MB is the subject. You need [the eviction threshold you configured in lab 12](12-an-eviction-you-configured.md): it's one of the terms, and the one people leave out. This is [objective 5](../../phases/06-kubelet-node.md#objectives).

## Why this matters

On a node this small, every term in the allocatable formula is a visible fraction of the total. The eviction threshold turns out to be a permanent tax on what pods can request, not just a runtime behaviour. [Lab 20](20-the-node-refuses-what-the-scheduler-allowed.md) compares a pod against the number you compute here.

## Steps

### 1. Read the design document

Read the node-allocatable design document (item 15) for the four-way split: capacity, `kubeReserved`, `systemReserved`, and the eviction threshold. Answer the enforcement question: which of those reservations is *enforced* by a cgroup, and which is only arithmetic?

:white_check_mark: **Expect:** `allocatable = capacity − kubeReserved − systemReserved − eviction-hard`. A reservation is enforced only when `enforceNodeAllocatable` names it and its cgroup is configured.

### 2. Collect the terms

```sh
ssh zain@10.10.10.131 'awk "/MemTotal/ {print}" /proc/meminfo'
kubectl get node pair-worker -o jsonpath='{.status.capacity.memory}{"\t"}{.status.allocatable.memory}{"\n"}'
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/configz" \
  | jq '.kubeletconfig | {kubeReserved, systemReserved, evictionHard, enforceNodeAllocatable, kubeReservedCgroup, systemReservedCgroup}'
```

:white_check_mark: **Expect:**

- `capacity.memory` equal to `MemTotal`, in Ki.
- `evictionHard` with `memory.available: 700Mi` from lab 12.
- No `kubeReserved` or `systemReserved`, and `enforceNodeAllocatable` naming only `pods`.

### 3. Write the subtraction before comparing

Five lines: `MemTotal` → `capacity` → minus `kubeReserved` → minus `systemReserved` → minus the `memory.available` hard threshold → `allocatable`. Predict each value, then compare with what you collected.

:white_check_mark: **Expect:** the subtraction closes exactly. Here it comes down to `allocatable = capacity − 700Mi`.

### 4. Account for the first line

```sh
ssh zain@10.10.10.131 'free -m; cat /proc/meminfo | head -3'
```

`MemTotal` is already less than 2048MB before Kubernetes has done anything. Find out what took it (the kernel image, reserved regions, the virtio balloon) and note the amount.

:white_check_mark: **Expect:** `MemTotal` below 2048MB, and a named cause for the gap. This is the line that surprises people.

### 5. Prove the formula by changing a term

Lower the eviction threshold and watch `allocatable` follow:

```sh
ssh zain@10.10.10.131 'sudo sed -i "s/memory.available: \"700Mi\"/memory.available: \"200Mi\"/" /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet'
sleep 20; kubectl get node pair-worker -o jsonpath='{.status.allocatable.memory}{"\n"}'
```

:white_check_mark: **Expect:** `allocatable` up by exactly 500Mi (512000Ki).

**Why:** **the eviction threshold is a permanent tax on schedulable memory.** A conservative threshold quietly shrinks the cluster, and nobody attributes the missing memory to it.

Then put it back, because [lab 20](20-the-node-refuses-what-the-scheduler-allowed.md) needs the aggressive value:

```sh
ssh zain@10.10.10.131 'sudo sed -i "s/memory.available: \"200Mi\"/memory.available: \"700Mi\"/" /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet'
sleep 20; kubectl get node pair-worker -o jsonpath='{.status.allocatable.memory}{"\n"}'
```

:white_check_mark: **Expect:** `allocatable` back to the value from step 2.

### 6. Check what the cgroup actually enforces

```sh
ssh zain@10.10.10.131 'cat /sys/fs/cgroup/kubepods.slice/memory.max'
```

:white_check_mark: **Expect:** `capacity` in bytes, not `allocatable`. This answers [lab 15's](15-the-cgroup-tree-under-one-pod.md) fourth question.

**Why:** the kubelet sizes `kubepods.slice` as capacity minus `kubeReserved` and `systemReserved` (`getNodeAllocatableAbsoluteImpl` in `pkg/kubelet/cm/node_container_manager_linux.go`). The eviction threshold isn't subtracted there. Both reservations are zero on this node, and neither has a cgroup of its own. So they're asserted by arithmetic and enforced by nothing. A greedy system daemon can take memory the kubelet thought was reserved, and the eviction manager finds out afterwards like everyone else.

### 7. Compare with the scheduler's view

```sh
kubectl describe node pair-worker | sed -n '/Allocated resources/,/^Events/p'
```

:white_check_mark: **Expect:** requests and limits, not usage. They bear no relation to what the node is actually using.

**Why:** capacity, allocatable and allocated are three numbers for three questions. [P5](../../phases/05-scheduler.md#m5-3) used the third; this phase uses the first two.

## Takeaway

> Allocatable is capacity minus the reservations minus the hard eviction threshold. The threshold is a tax you pay whether or not anything is ever evicted.

## Write down

- [ ] The five-line subtraction with sources. [The module's write-down](../../phases/06-kubelet-node.md#m6-4) is this arithmetic.
- [ ] The before and after `allocatable` for the threshold change.
- [ ] One sentence on the difference between a reservation that is enforced and one that is only asserted.

## Clean up

Nothing was created. **Confirm the threshold is back at `700Mi`:**

```sh
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/configz" | jq '.kubeletconfig.evictionHard'
```

**The topology stays.**

??? info "Resource notes"
    Two kubelet restarts on the worker. Pods keep running across them. Confirm it while you're here: it's [drill 6.C2's](22-6c2-the-kubelet-stops-the-pods-do-not.md) claim, arriving early and for free.
