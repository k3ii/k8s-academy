<a id="finalizer-deadlock"></a>
# A PVC that will not delete, cleared correctly

!!! abstract "At a glance"
    **You will learn:** a `Terminating` PVC held by `kubernetes.io/pvc-protection` is released by removing its consumer. Stripping the finalizer instead lets the reclaim run under a pod that is still using the volume. Stripping `kubernetes.io/pv-protection` from a bound PV leaves a real orphan: a backing directory nobody will ever clean up.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [snapshots](10-snapshot-and-restore.md). This lab uses `local-path` from [lab 4](04-delayed-binding-observed.md), so the backing directories are plain folders under `/opt/local-path-provisioner` on the worker that you can list.

## Why this matters

A PVC stuck in `Terminating` is one of the most searched storage problems, and the most common answer online is to patch the finalizer away. Here you do the right fix and the wrong one side by side. The finalizer is not an obstacle. It is a controller saying "not yet", and removing it doesn't cancel the work that was waiting.

## Steps

### 1. Create a PVC with a consumer, then delete the PVC

```sh
kubectl create ns fin
for n in a b c; do
kubectl apply -f - <<EOF
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: pvc-$n, namespace: fin}
spec:
  storageClassName: local-path
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 100Mi}}
---
apiVersion: v1
kind: Pod
metadata: {name: pod-$n, namespace: fin}
spec:
  containers:
  - name: app
    image: busybox:1.37
    command: [sh, -c, 'while true; do date >> /data/log || echo WRITE FAILED; sleep 2; done']
    volumeMounts: [{name: data, mountPath: /data}]
  volumes:
  - name: data
    persistentVolumeClaim: {claimName: pvc-$n}
EOF
done
kubectl -n fin wait --for=condition=Ready pod --all
kubectl -n fin delete pvc pvc-a --wait=false
kubectl -n fin get pvc pvc-a
```

:white_check_mark: **Expect:** three pods `Running` on `pair-worker`, and three directories `/opt/local-path-provisioner/pvc-<uid>_fin_pvc-<n>` on the worker. `pvc-a` shows `Terminating` and stays that way.

### 2. Identify the finalizer and what holds it

```sh
kubectl -n fin get pvc pvc-a -o jsonpath='{.metadata.finalizers}{"\n"}'
kubectl -n fin get pvc pvc-a -o jsonpath='{.metadata.deletionTimestamp}{"\n"}'
kubectl -n fin describe pvc pvc-a | grep 'Used By'
```

:white_check_mark: **Expect:** `["kubernetes.io/pvc-protection"]`, a deletion timestamp, and `Used By: pod-a`.

**Why:** the `pvcprotection` controller in the kube-controller-manager keeps the finalizer while any pod that is scheduled and not finished names the PVC.

### 3. Clear it correctly: delete the consumer

```sh
kubectl -n fin delete pod pod-a
kubectl -n fin get pvc pvc-a
kubectl get pv
ssh zain@10.10.10.131 'ls /opt/local-path-provisioner'
```

:white_check_mark: **Expect:** once the pod is gone, `pvc-a` disappears by itself. Its PV is deleted (reclaim policy `Delete`), and the `pvc-<uid>_fin_pvc-a` directory is gone from the worker.

**Why:** the controller removed its own finalizer once the pod had finished, so the reclaim ran after the volume was unmounted.

### 4. Do it wrong, on purpose: strip `pvc-protection` from a PVC in use

```sh
kubectl -n fin delete pvc pvc-b --wait=false
kubectl -n fin patch pvc pvc-b -p '{"metadata":{"finalizers":null}}' --type=merge
kubectl -n fin get pvc
kubectl get pv
kubectl -n local-path-storage get pods
ssh zain@10.10.10.131 'ls /opt/local-path-provisioner'
kubectl -n fin logs pod-b --tail=5
kubectl -n fin get pod pod-b
```

:white_check_mark: **Expect:**

- `pvc-b` is gone at once. Its PV goes `Released`, then is deleted, and a short-lived helper pod in `local-path-storage` removes the `pvc-<uid>_fin_pvc-b` directory.
- `pod-b` is still `Running`, but its log now shows `WRITE FAILED`: the directory under its mount was deleted while it was using it.

**Why:** the finalizer was holding back the reclaim until nothing used the volume. Stripping it didn't skip that work; it ran the work early, against a live consumer. With a real storage system this is deleting a disk that is still mounted.

### 5. Make a real orphan: strip `pv-protection` from a bound PV

`pv-protection` is held by the PVC, not by a pod: the controller keeps it while the PV is `Bound`. Delete the pod so only the PVC holds the volume, then delete the PV and strip its finalizer:

```sh
kubectl -n fin delete pod pod-c
PV=$(kubectl -n fin get pvc pvc-c -o jsonpath='{.spec.volumeName}')
kubectl delete pv $PV --wait=false
kubectl get pv $PV -o jsonpath='{.metadata.finalizers} {.status.phase}{"\n"}'
kubectl patch pv $PV -p '{"metadata":{"finalizers":null}}' --type=merge
kubectl -n fin get pvc pvc-c
kubectl -n fin describe pvc pvc-c | sed -n '/Events/,$p'
ssh zain@10.10.10.131 'ls /opt/local-path-provisioner'
```

:white_check_mark: **Expect:**

- Before the patch: `["kubernetes.io/pv-protection"] Bound`, and the PV stays `Terminating`.
- After the patch: the PV is gone. `pvc-c` shows `Lost`, with a `ClaimLost` warning: `Bound claim has lost its PersistentVolume. Data on the volume is lost!`
- The `pvc-<uid>_fin_pvc-c` directory is still on the worker, and it stays there.

**Why:** the provisioner deletes backing storage when it deletes a PV object it reclaims. Here the PV object vanished without a reclaim, so nothing remembers that the directory exists. The correct fix was to delete the PVC (and its pods) and let the PV follow.

### 6. Look for the controller's side of it

```sh
kubectl -n kube-system logs -l component=kube-controller-manager --tail=200 | grep -i protection
kubectl get pv,pvc -A -o custom-columns=KIND:.kind,NAME:.metadata.name,FINALIZERS:.metadata.finalizers,DELETED:.metadata.deletionTimestamp
```

:white_check_mark: **Expect:** probably no `protection` lines. The controllers log `Keeping PVC because it is being used` and the finalizer changes only at verbosity 2 and 3, and kubeadm runs the kube-controller-manager at the default 0. The custom columns show which objects still carry a finalizer.

## Takeaway

> A finalizer is queued work. Remove the thing it waits for, and it finishes the work and removes itself. Remove the finalizer, and the work either runs too early or never runs.

## Write down

- [ ] Why stripping a finalizer is the wrong fix, stated in terms of the work the controller had queued. [Checklist item](../../phases/08-storage.md#checklist); it is also the most common wrong answer on the internet.
- [ ] What holds `pvc-protection` (a pod) and what holds `pv-protection` (a bound PVC).
- [ ] The path of the orphaned directory from step 5.

??? question "Check yourself"
    In step 4, why was the backing directory deleted at all, when the volume was still in use?

    ??? success "Answer"
        Once the PVC object was gone, the PV was no longer bound, so it went `Released` and its `Delete` reclaim policy ran. Only the PVC finalizer had stopped that from happening while a pod still used the volume.

## Clean up

Remove the lab's objects and the orphan by hand:

```sh
kubectl delete ns fin
ssh zain@10.10.10.131 'sudo rm -rf /opt/local-path-provisioner/pvc-*_fin_pvc-c'
ssh zain@10.10.10.131 'ls /opt/local-path-provisioner'
```

Leave the cluster up. The build-track exercises run alongside these modules and [stage 1](12-csi-driver-sanity.md) does not touch it.
