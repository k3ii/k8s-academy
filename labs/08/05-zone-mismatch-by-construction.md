<a id="zone-mismatch-by-construction"></a>
# Build the failure that delayed binding prevents

!!! abstract "At a glance"
    **You will learn:** that with `Immediate` binding you can strand a volume in one topology domain while the only pod that wants it must run in another, and the cluster won't fix it. With `WaitForFirstConsumer` the same construction can't be built.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [delayed binding](04-delayed-binding-observed.md), with `lp-now` and `lp-wait`. Two nodes are the minimum for this and exactly enough: one domain each.

    **Keep it running:** `pair`, `local-path-provisioner` and both classes. The Clean up removes the zone labels and the pinned PVs.

## Why this matters

This is a common production incident. A disk is created in zone A before anyone asks where the pod will run, and the pod is then forced into zone B by a selector, a taint, or capacity. The pod sits `Pending` forever, and the message names the volume, not the selector. Building it by hand makes the message familiar before you meet it at 3 a.m.

## Steps

All commands run on `pair-cp`.

### 1. Label the nodes as two zones

```sh
kubectl label node pair-cp topology.kubernetes.io/zone=alpha
kubectl label node pair-worker topology.kubernetes.io/zone=beta
kubectl get nodes -L topology.kubernetes.io/zone
```

:white_check_mark: **Expect:** `pair-cp` in `alpha`, `pair-worker` in `beta`.

### 2. Create a volume that lives only in `alpha`, under the `Immediate` class

`local-path` can't provision for an `Immediate` class ([lab 4](04-delayed-binding-observed.md) showed why), and it ignores `allowedTopologies`. So build the stranded volume by hand: a PV whose node affinity pins it to `alpha`, in class `lp-now`.

```sh
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: PersistentVolume
metadata: {name: zone-alpha-now}
spec:
  capacity: {storage: 1Gi}
  accessModes: [ReadWriteOnce]
  storageClassName: lp-now
  persistentVolumeReclaimPolicy: Retain
  hostPath: {path: /mnt/zone-alpha-now}
  nodeAffinity:
    required:
      nodeSelectorTerms:
      - matchExpressions:
        - {key: topology.kubernetes.io/zone, operator: In, values: [alpha]}
EOF
kubectl get pv zone-alpha-now -o jsonpath='{.spec.nodeAffinity}' | jq
```

:white_check_mark: **Expect:** the PV is `Available`, and its node affinity requires zone `alpha`.

### 3. Claim it under `Immediate`

```sh
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: strand-now}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: lp-now
  resources: {requests: {storage: 1Gi}}
EOF
kubectl get pvc strand-now
```

:white_check_mark: **Expect:** `strand-now` is `Bound` to `zone-alpha-now` at once, before any pod exists.

**Why:** under `Immediate`, the PV controller matches as soon as the claim appears. It ignores the PV's node affinity, because no node has been chosen yet. The volume is now placed in `alpha` for good.

### 4. Ask for a pod in `beta`

Predict in your journal what the pod does and what the scheduler says. Then:

```sh
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: Pod
metadata: {name: strand-now-pod}
spec:
  nodeSelector: {topology.kubernetes.io/zone: beta}
  containers:
  - name: app
    image: busybox:1.37
    command: [sh, -c, 'sleep infinity']
    volumeMounts: [{name: data, mountPath: /data}]
  volumes:
  - name: data
    persistentVolumeClaim: {claimName: strand-now}
EOF
sleep 5
kubectl describe pod strand-now-pod | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** the pod stays `Pending`. The `FailedScheduling` message counts `0/2 nodes are available` and names `node(s) didn't match PersistentVolume's node affinity` for `pair-worker`. The control plane is rejected for its taint.

**Why:** the only node allowed by the selector is in `beta`, and the volume can only be used in `alpha`. The scheduler's `volumebinding` `Filter` checks a bound PV's node affinity against each node. Nothing in the cluster will move the volume. Deleting the pod and retrying changes nothing.

### 5. Build the same thing under `WaitForFirstConsumer`

Same pinned PV, same claim and same pod, but in class `lp-wait`:

```sh
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: PersistentVolume
metadata: {name: zone-alpha-wait}
spec:
  capacity: {storage: 1Gi}
  accessModes: [ReadWriteOnce]
  storageClassName: lp-wait
  persistentVolumeReclaimPolicy: Retain
  hostPath: {path: /mnt/zone-alpha-wait}
  nodeAffinity:
    required:
      nodeSelectorTerms:
      - matchExpressions:
        - {key: topology.kubernetes.io/zone, operator: In, values: [alpha]}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: strand-wait}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: lp-wait
  resources: {requests: {storage: 1Gi}}
EOF
kubectl get pvc strand-wait
```

:white_check_mark: **Expect:** `strand-wait` is `Pending` with `WaitForFirstConsumer`. `zone-alpha-wait` stays `Available`. Nothing has been placed.

### 6. Add the `beta` pod

```sh
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: Pod
metadata: {name: strand-wait-pod}
spec:
  nodeSelector: {topology.kubernetes.io/zone: beta}
  containers:
  - name: app
    image: busybox:1.37
    command: [sh, -c, 'sleep infinity']
    volumeMounts: [{name: data, mountPath: /data}]
  volumes:
  - name: data
    persistentVolumeClaim: {claimName: strand-wait}
EOF
kubectl get pod strand-wait-pod -o wide --watch
```

Stop the watch once the pod runs. Then:

```sh
kubectl get pvc strand-wait
kubectl get pv
```

:white_check_mark: **Expect:** `strand-wait-pod` is `Running` on `pair-worker`. `strand-wait` is bound to a new PV that `local-path` made on `pair-worker`. `zone-alpha-wait` is still `Available`.

**Why:** the scheduler had both constraints in hand at once. On `pair-worker`, the `alpha` PV doesn't fit, so the plugin chose to provision instead. The placement decision was made once, with the pod's node known. The strand can't be built.

## Takeaway

> `Immediate` decides where the data lives before it knows where the pod runs. Once that guess is wrong, nothing in Kubernetes moves the volume.

## Write down

- [ ] One paragraph describing this failure to someone who hasn't done this phase. [The checklist asks for it](../../phases/08-storage.md#checklist).
- [ ] The exact `FailedScheduling` reason from step 4, and why it names the volume and not the `nodeSelector`.

## Clean up

Leave `pair` up. Remove the pods, claims, the two pinned PVs and the zone labels, so [the Pending drill](06-four-ways-a-pvc-stays-pending.md) starts from a plain cluster. Keep `lp-now`, `lp-wait` and `local-path-provisioner`.

```sh
kubectl delete pod strand-now-pod strand-wait-pod
kubectl delete pvc strand-now strand-wait
kubectl delete pv zone-alpha-now zone-alpha-wait
kubectl label node pair-cp pair-worker topology.kubernetes.io/zone-
kubectl get pv,pvc
```

:white_check_mark: **Expect:** no PVs and no claims. The PV `local-path` made is deleted with its claim.
