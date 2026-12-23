<a id="oom-score-adj-from-the-formula"></a>
# Compute the number the kernel will use, then read it out of /proc

!!! abstract "At a glance"
    **You will learn:** the kubelet turns QoS class into one integer per container, `oom_score_adj`. For Burstable pods that integer depends on the container's memory request and the node's capacity. So two Burstable pods on one node get **different** values, and you can predict both to the digit.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the five classifications from lab 6](06-three-pods-three-classes.md); the class is the input to this formula. The pods must run on the worker `.131`, because the formula divides by *that node's* capacity. Replace `pair-worker` with your worker's node name.

## Why this matters

[Lab 6](06-three-pods-three-classes.md) showed that the class is decided by the API server. This is where the node uses it: the kernel's OOM killer reads `oom_score_adj`, not the QoS class. [Drill 6.C3](09-6c3-who-killed-the-pod.md) reads these same numbers out of a real kill.

## Steps

### 1. Read the policy

Read `pkg/kubelet/qos/policy.go`. It is small. Find, with `file:line`, the constant for Guaranteed, the constant for BestEffort, and the Burstable expression with its clamps.

Then answer [module 6.2's second question](../../phases/06-kubelet-node.md#m6-2): why do those values make the kernel pick BestEffort first? Answer from the [`oom_score`/`oom_score_adj` arithmetic in P0](../../phases/00-linux-primitives.md), not from the comment.

:white_check_mark: **Expect:**

- Guaranteed: `-997`. BestEffort: `1000`.
- Burstable: `1000 - (1000*memoryRequest)/memoryCapacity`, raised to at least `3` (`1000 + guaranteedOOMScoreAdj`) and lowered to `999` if it would equal `1000`.
- Node-critical pods get `-997` whatever their class. A sidecar is never given a higher value than the regular container with the smallest request.

### 2. Find what the kubelet does not set

Find which process in a pod the kubelet does **not** apply this formula to:

```sh
grep -rn 'oom' ~/src/kubernetes/pkg/kubelet/kuberuntime/ | grep -i score
```

:white_check_mark: **Expect:** one hit, `lcr.OomScoreAdj = … GetContainerOOMScoreAdjust(…)` in `kuberuntime_container_linux.go`. It covers application containers only. The kubelet never sets the sandbox's value; containerd does, with its own constant `defaultSandboxOOMAdj = -998`.

### 3. Get the denominator

```sh
kubectl get node pair-worker -o jsonpath='{.status.capacity.memory}{"\n"}'
```

:white_check_mark: **Expect:** a value in `Ki`, a little under 2Gi. Capacity, not allocatable, is what the kubelet passes to the formula.

### 4. Compute four numbers on paper, then create the pods

One Guaranteed, one BestEffort, and two Burstable pods whose memory requests differ by a factor of four. Compute all four values first, using integer division. Then:

```sh
kubectl create ns oom-score
for spec in "g 128Mi 128Mi" "b1 128Mi 512Mi" "b2 512Mi 1Gi"; do
  set -- $spec
  kubectl -n oom-score apply -f - <<EOF2
apiVersion: v1
kind: Pod
metadata: {name: $1}
spec:
  nodeName: pair-worker
  containers:
  - name: c
    image: registry.k8s.io/pause:3.10
    resources: {requests: {cpu: 50m, memory: $2}, limits: {cpu: 50m, memory: $3}}
EOF2
done
kubectl -n oom-score run be --image=registry.k8s.io/pause:3.10 --restart=Never --overrides='{"spec":{"nodeName":"pair-worker"}}'
```

:white_check_mark: **Expect:** four pods `Running` on the worker: `g` Guaranteed, `b1` and `b2` Burstable, `be` BestEffort. Check with `kubectl -n oom-score get pods -o custom-columns=NAME:.metadata.name,QOS:.status.qosClass`.

**Why every pod sets cpu:** Guaranteed needs cpu *and* memory limits on every container ([lab 6](06-three-pods-three-classes.md)). Without the cpu fields, `g` would be Burstable.

### 5. Read the truth off the node

```sh
ssh zain@10.10.10.131 'for p in $(sudo crictl ps -q); do
    pid=$(sudo crictl inspect $p | jq -r .info.pid)
    name=$(sudo crictl inspect $p | jq -r .status.metadata.name)
    printf "%-12s pid=%-7s oom_score_adj=%-6s oom_score=%s\n" "$name" "$pid" \
      "$(cat /proc/$pid/oom_score_adj)" "$(cat /proc/$pid/oom_score)"
  done'
```

:white_check_mark: **Expect:** your predictions match. The Burstable pod with the larger request has the *lower* value.

**Why:** a larger request buys a lower score and so more protection. That is the whole design, and it is why "set requests" is real advice, not paperwork.

### 6. Read the sandboxes too

```sh
ssh zain@10.10.10.131 'for s in $(sudo crictl pods -q); do
    pid=$(sudo crictl inspectp $s | jq -r .info.pid)
    printf "sandbox pid=%-7s adj=%s\n" "$pid" "$(cat /proc/$pid/oom_score_adj)"
  done'
```

:white_check_mark: **Expect:** `-998` on every sandbox, below every container the kubelet scored. (In step 5, `kube-proxy` shows `-999`: it sets its own value at startup.)

**Why:** the asymmetry is deliberate. Killing a sandbox destroys the pod's network namespace, so the kernel is steered away from the one process whose death the pod cannot recover from.

### 7. Separate `oom_score` from `oom_score_adj`

Compare the two columns from step 5.

:white_check_mark: **Expect:** `oom_score` differs from `oom_score_adj`.

**Why:** `oom_score` is the effective badness, and it includes current memory use. `oom_score_adj` is the fixed offset, and it is the only one `policy.go` sets. Mixing them up is the most common mistake in OOM post-mortems.

## Takeaway

> The kernel kills by `oom_score_adj`, which the kubelet derives from QoS class and, for Burstable pods, from the memory request divided by node capacity.

## Write down

- [ ] The four predictions and the four observed values.
- [ ] The `policy.go:line` for each of the three cases.
- [ ] The sandbox's value, and one sentence on why it does not come from the formula. This is [the phase's 6.2 write-down](../../phases/06-kubelet-node.md#checklist).

## Clean up

```sh
kubectl delete ns oom-score
```

**The topology stays.** [The Chaos Mesh install](08-chaos-mesh-at-582mi.md) is next, and it needs the worker's memory picture unchanged.

??? info "Resource notes"
    The *requests* here total 768Mi on a 2048MB worker, on purpose: `pause` pods use almost nothing, so this is the phase's cheapest proof that the scheduler's arithmetic and the node's real usage are unrelated numbers. These pods set `nodeName`, so they skip the scheduler. If the worker cannot fit a request, the kubelet rejects the pod with `OutOfmemory` instead of leaving it `Pending`. Lower `b2`'s request rather than growing the node.
