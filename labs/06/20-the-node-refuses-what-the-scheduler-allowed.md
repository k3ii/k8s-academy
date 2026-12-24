<a id="the-node-refuses-what-the-scheduler-allowed"></a>
# Bypass the scheduler entirely and meet the node's own admission check

!!! abstract "At a glance"
    **You will learn:** the scheduler's decision isn't the last word. The kubelet runs its own admission over every pod assigned to it, against the node's *current* allocatable, and it can refuse a pod. The refusal has its own reason string and its own code path, and neither is the scheduler's.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with the worker's aggressive `evictionHard` still in place. You need [the allocatable arithmetic](17-where-the-ram-went.md), which is the number the check compares against, and [P5's scheduling](../../phases/05-scheduler.md#m5-3), which is the decision you bypass.

## Why this matters

A `Pending` pod and a `Failed` pod can be the same request, refused by different components. Telling them apart decides where you look. This lab produces both from one pod spec, then restores the worker to a normal configuration for the rest of the phase.

## Steps

### 1. Read the node's admission code

Read `pkg/kubelet/lifecycle/predicate.go` (item 17). Answer:

- Which predicates run at the node, and what reason does each produce?
- **Why does the same check exist in two places?**

Then find the caller, so you can name the point in a pod's life where the node gets its veto. Start from `HandlePodAdditions` in `kubelet.go`.

:white_check_mark: **Expect:**

- `generalFilter` runs the scheduler's own `AdmissionCheck` (resources, node affinity, node name, host ports), plus a `NoExecute` taint check. A resource shortfall becomes `OutOf<resource>`, for example `OutOfmemory` or `OutOfcpu`.
- `HandlePodAdditions` calls `kl.allocationManager.AddPod`, which runs the admit handlers. A refusal goes to `kl.rejectPod`, which sets phase `Failed` before any container exists.

### 2. Read the current allocatable

```sh
kubectl get node pair-worker -o jsonpath='{.status.allocatable.memory}{"\n"}'
```

:white_check_mark: **Expect:** the value you computed in lab 17, well under the 4Gi the next step requests.

### 3. Assign a pod past the scheduler

`nodeName` binds the pod directly, so the scheduler never sees it:

```sh
kubectl create ns admit
kubectl -n admit apply -f - <<'EOF2'
apiVersion: v1
kind: Pod
metadata: {name: too-big}
spec:
  nodeName: pair-worker
  containers:
  - name: c
    image: registry.k8s.io/pause:3.10
    resources: {requests: {memory: 4Gi}}
EOF2
```

:white_check_mark: **Expect:** `pod/too-big created`. The API server accepts it.

### 4. Read the refusal from three places

```sh
kubectl -n admit get pod too-big -o jsonpath='{.status.phase}{"\t"}{.status.reason}{"\t"}{.status.message}{"\n"}'
kubectl -n admit get events --field-selector involvedObject.name=too-big
ssh zain@10.10.10.131 'sudo journalctl -u kubelet --since "-2 min" | grep -i -e admit -e "predicate"'
ssh zain@10.10.10.131 'sudo crictl pods | grep too-big'
```

:white_check_mark: **Expect:**

- Phase `Failed`, reason `OutOfmemory`, and a message like `Pod was rejected: Node didn't have enough resource: memory, requested: 4294967296, used: …, capacity: …`. The "capacity" in that message is the node's allocatable.
- A `Warning` event with reason `OutOfmemory`, from the kubelet.
- The journal may print nothing: `Predicate failed on Pod` is logged only at `-v=2` or higher. The status and the event are the reliable record.
- `crictl pods` prints nothing. No image pull, no sandbox, no container.

**Why:** admission runs before the runtime is asked for anything. That's why it's worth having twice.

### 5. Submit the same pod through the scheduler

The control: the identical request *without* `nodeName`:

```sh
kubectl -n admit run too-big-2 --image=registry.k8s.io/pause:3.10 --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"c","image":"registry.k8s.io/pause:3.10","resources":{"requests":{"memory":"4Gi"}}}]}}'
kubectl -n admit get pod too-big-2 -o jsonpath='{.status.phase}{"\t"}{.status.conditions[0].reason}{"\t"}{.status.conditions[0].message}{"\n"}'
```

:white_check_mark: **Expect:** phase `Pending`, reason `Unschedulable`, and a message like `0/2 nodes are available: …` counting the nodes that didn't fit. It stays `Pending`.

**Why:** two rejections of the same request, in different phases, with different reasons, from different components. Only one leaves a corpse. A `Pending` pod is a cluster that hasn't decided. A `Failed`/`OutOfmemory` pod is a node that decided against you. You diagnose them in different places.

## Takeaway

> The scheduler can only say "not yet". The kubelet can say "no", and that pod is `Failed` for good.

## Write down

- [ ] The two reasons, with the code that produced each: `predicate.go:line` for one, [P5's plugin](../../phases/05-scheduler.md#m5-3) for the other.
- [ ] One sentence on when the node's check is the *only* one that can be right: the race the doubled check exists for.

## Clean up

Delete the namespace, then **restore the worker's kubelet to its original configuration**. The aggressive threshold has done its work, and every remaining lab wants a normal node:

```sh
kubectl delete ns admit
ssh zain@10.10.10.131 'sudo cp /var/lib/kubelet/config.yaml.orig /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet'
sleep 20; kubectl get node pair-worker -o jsonpath='{.status.allocatable.memory}{"\n"}'
```

The last line should show allocatable up by the difference you'd predict from [lab 17](17-where-the-ram-went.md): the arithmetic confirmed a third time, in the other direction. **The topology stays.**

??? info "Resource notes"
    Nothing runs; both pods are refused. Zero cost.
