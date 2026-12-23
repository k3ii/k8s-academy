<a id="three-pods-three-classes"></a>
# Classify five pods from the algorithm, then let the API server mark your paper

!!! abstract "At a glance"
    **You will learn:** QoS class is a pure function of requests and limits, with no node state in it. You can classify any pod from `ComputePodQOS` alone, including the three cases people reliably get wrong.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, though only the API server matters: **classification never reaches the node**, and proving that is part of the lab. Nothing earlier in this phase is needed. It rests on [P5's resource arithmetic](../../phases/05-scheduler.md#m5-3), where requests were promises the scheduler counted.

## Why this matters

In P5 requests and limits decided where a pod could go. Here the same two fields decide who dies first. The class you compute here is the input to [lab 7's OOM score](07-oom-score-adj-from-the-formula.md) and to [the eviction ranking](11-synchronize-and-the-ranking.md).

## Steps

### 1. Read the algorithm

Read `~/src/design-proposals-archive/node/resource-qos.md` (item 7) for the *why*. Then the code:

```sh
sed -n '/^func GetPodQOS/,/^}/p;/^func ComputePodQOS/,/^}/p' ~/src/kubernetes/pkg/apis/core/v1/helper/qos/qos.go
```

`GetPodQOS` returns `status.qosClass` if it is already set, and otherwise calls `ComputePodQOS`, which holds the algorithm. Answer [module 6.2's question](../../phases/06-kubelet-node.md#m6-2) from the code: what exact combination of requests and limits gives each class?

:white_check_mark: **Expect:** three rules. BestEffort: no requests and no limits anywhere. Guaranteed: every container (init containers included) has cpu *and* memory limits, and the summed requests equal the summed limits. Burstable: everything else.

### 2. Predict, then apply

Write your five answers down first. Then:

```sh
kubectl create ns qos-lab
kubectl -n qos-lab apply -f - <<'EOF2'
apiVersion: v1
kind: Pod
metadata: {name: a-limits-only}
spec:
  nodeSelector: {node-role.kubernetes.io/control-plane: ""}
  tolerations: [{operator: Exists}]
  containers:
  - {name: c, image: registry.k8s.io/pause:3.10, resources: {limits: {cpu: 100m, memory: 64Mi}}}
---
apiVersion: v1
kind: Pod
metadata: {name: b-equal-both}
spec:
  nodeSelector: {node-role.kubernetes.io/control-plane: ""}
  tolerations: [{operator: Exists}]
  containers:
  - {name: c, image: registry.k8s.io/pause:3.10, resources: {requests: {cpu: 100m, memory: 64Mi}, limits: {cpu: 100m, memory: 64Mi}}}
---
apiVersion: v1
kind: Pod
metadata: {name: c-cpu-only}
spec:
  nodeSelector: {node-role.kubernetes.io/control-plane: ""}
  tolerations: [{operator: Exists}]
  containers:
  - {name: c, image: registry.k8s.io/pause:3.10, resources: {requests: {cpu: 100m}, limits: {cpu: 100m}}}
---
apiVersion: v1
kind: Pod
metadata: {name: d-two-containers}
spec:
  nodeSelector: {node-role.kubernetes.io/control-plane: ""}
  tolerations: [{operator: Exists}]
  containers:
  - {name: strict, image: registry.k8s.io/pause:3.10, resources: {requests: {cpu: 50m, memory: 32Mi}, limits: {cpu: 50m, memory: 32Mi}}}
  - {name: loose, image: registry.k8s.io/pause:3.10, resources: {requests: {cpu: 50m, memory: 32Mi}}}
---
apiVersion: v1
kind: Pod
metadata: {name: e-nothing}
spec:
  nodeSelector: {node-role.kubernetes.io/control-plane: ""}
  tolerations: [{operator: Exists}]
  containers:
  - {name: c, image: registry.k8s.io/pause:3.10}
EOF2
```

:white_check_mark: **Expect:** five pods `Running` on the control plane, and five written predictions.

### 3. Mark your paper

```sh
kubectl -n qos-lab get pods -o custom-columns=NAME:.metadata.name,QOS:.status.qosClass
```

:white_check_mark: **Expect:**

- `a-limits-only` is **Guaranteed**. This is the first surprise.
- `b-equal-both` is Guaranteed, `e-nothing` is BestEffort.
- `c-cpu-only` is **Burstable**, even though its cpu request equals its limit.
- `d-two-containers` is **Burstable**.

**Why:**

- Limits with no requests are defaulted to equal the limits when the pod is created. The loosest-looking spec gets the strictest class.
- The class is decided across *all* resources, and `c-cpu-only` has no memory limit.
- One loose container is enough. Guaranteed is an all-or-nothing property of the whole pod, which is why one sidecar can quietly downgrade a carefully tuned workload.

### 4. Quote the branch for each mistake

For every pod you got wrong, find the branch in `ComputePodQOS` that decided it.

:white_check_mark: **Expect:** one quoted line per mistake.

### 5. Prove classification is node-independent

Pick the pod you were most confident about. Delete it, change only where it lands (drop the `nodeSelector` and `tolerations` so it goes to the worker), and re-apply it. Compare the class.

Then find who writes `status.qosClass`. Create a pod that fits on no node, so no kubelet ever sees it:

```sh
kubectl -n qos-lab run f-fits-nowhere --image=registry.k8s.io/pause:3.10 --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"c","image":"registry.k8s.io/pause:3.10","resources":{"requests":{"memory":"64Gi"}}}]}}'
kubectl -n qos-lab get pod f-fits-nowhere -o jsonpath='{.status.phase} {.status.qosClass}{"\n"}'
```

:white_check_mark: **Expect:** the same class on the worker as on the control plane, and `Pending Burstable` for `f-fits-nowhere`.

**Why:** `status.qosClass` is set before any node accepts the pod, so the API server writes it, not the kubelet. Classification is API-level. [Lab 7](07-oom-score-adj-from-the-formula.md) is where the node finally gets a say.

## Takeaway

> QoS class comes from requests and limits alone. Limits-only is Guaranteed, and one loose container makes the whole pod Burstable.

## Write down

- [ ] Your five predictions against the five answers.
- [ ] The `qos.go` line for each mistake.
- [ ] A one-line rule per class. [The phase's checklist](../../phases/06-kubelet-node.md#checklist) asks for it and [the eviction ranking](11-synchronize-and-the-ranking.md) uses it.

## Clean up

```sh
kubectl delete ns qos-lab
```

**The topology stays.**

??? info "Resource notes"
    Five `pause` pods pinned to the control plane, a few MB in total. They sit on `.130` on purpose. From [the OOM drill](09-6c3-who-killed-the-pod.md) on, the worker's 2048MB is the instrument, and stray pods there would cost you the baseline you are about to measure.
