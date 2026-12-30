<a id="expansion-two-phase"></a>
# Expansion is two phases, and you can get stuck between them

!!! abstract "At a glance"
    **You will learn:** one phase sets `FileSystemResizePending` and a different one clears it, and you can name which is which. You also recover from an expansion the backing store can't satisfy, without deleting the PVC.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [the unmount](08-umount-under-a-running-pod.md), with the hostpath driver, PVC `vol8` (1Gi) and pod `writer` running, and `vol8.yaml` at hand. Have your answer to [module 8.5's reading question](../../phases/08-storage.md#m8-5) ready: which phase sets the condition, which clears it, and what must be true of the pod for the node phase to run.

    **Keep it running:** `vol8`, now 3Gi, and `writer`. [Snapshots](10-snapshot-and-restore.md) use them.

## Why this matters

Growing a volume takes two separate actors. A controller phase grows the volume in the storage system. A node phase grows the filesystem on the node where it is mounted. Between the two, the PVC sits in a half-finished state, and it can stay there. Since Kubernetes 1.34 (KEP-1790, `RecoverVolumeExpansionFailure`, GA), you can also back out of an expansion that can never succeed.

## Steps

### 1. Write down your prediction

Before you patch anything, write your reading-question answers in your journal: who sets `FileSystemResizePending`, who clears it, and what the node phase needs.

:white_check_mark: **Expect:** three short answers on paper. You score them against steps 4 and 5.

### 2. Try to expand on a class that forbids it

```sh
kubectl apply -f - <<'EOF'
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata: {name: no-expand}
provisioner: hostpath.csi.k8s.io
volumeBindingMode: Immediate
allowVolumeExpansion: false
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: fixed}
spec:
  storageClassName: no-expand
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 1Gi}}
EOF
kubectl get pvc fixed
kubectl patch pvc fixed -p '{"spec":{"resources":{"requests":{"storage":"2Gi"}}}}'
```

:white_check_mark: **Expect:** `fixed` is `Bound`, and the patch is refused:

```
persistentvolumeclaims "fixed" is forbidden: only dynamically provisioned pvc can be resized and the storageclass that provisions the pvc must support resize
```

**Why:** an admission plugin checks the class's `allowVolumeExpansion` before the change is stored. No controller ever sees it.

Remove the test objects:

```sh
kubectl delete pvc fixed && kubectl delete sc no-expand
```

### 3. Check that `vol8`'s class allows expansion

```sh
kubectl get sc csi-hostpath-sc -o jsonpath='{.allowVolumeExpansion}{"\n"}'
```

:white_check_mark: **Expect:** `true`.

### 4. Remove the consumer, then expand

Delete the pod so you can see the gap between the phases. Then start a watch loop in a second terminal, and patch the PVC from 1Gi to 2Gi:

```sh
kubectl delete pod writer
while sleep 1; do kubectl get pvc vol8 -o jsonpath='{.spec.resources.requests.storage} cap={.status.capacity.storage} alloc={.status.allocatedResources.storage} {.status.allocatedResourceStatuses} {.status.conditions[*].type}{"\n"}'; done
```

```sh
kubectl patch pvc vol8 -p '{"spec":{"resources":{"requests":{"storage":"2Gi"}}}}'
kubectl get pv $(kubectl get pvc vol8 -o jsonpath='{.spec.volumeName}') -o jsonpath='{.spec.capacity.storage}{"\n"}'
kubectl describe pvc vol8 | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:**

- The loop settles on `2Gi cap=1Gi alloc=2Gi {"storage":"NodeResizePending"} FileSystemResizePending`, and stays there.
- The PV already says `2Gi`. The PVC's `status.capacity` still says `1Gi`.
- Events: `ExternalExpanding` (from the kube-controller-manager, `waiting for an external controller to expand this PVC`), then `Resizing` and `FileSystemResizeRequired` from the `external-resizer`.
- `kubectl get pvc vol8 -o jsonpath='{.status.conditions[0].message}'` says `Waiting for user to (re-)start a pod to finish file system resize of volume on node.`

**Why:** the controller phase for a CSI volume runs in the **`csi-resizer` sidecar**, not in the kube-controller-manager. It calls `ControllerExpandVolume`. The driver answers that node expansion is required, so the sidecar sets the condition and stops.

### 5. Start the pod and watch the condition clear

```sh
kubectl apply -f vol8.yaml
kubectl wait --for=condition=Ready pod/writer
kubectl describe pvc vol8 | sed -n '/Events/,$p'
ssh zain@10.10.10.131 'sudo journalctl -u kubelet --since "-5 min" | grep -i resize'
```

:white_check_mark: **Expect:** within seconds the loop shows `2Gi cap=2Gi alloc=2Gi`, with no status and no condition. A `FileSystemResizeSuccessful` event appears on the PVC and the pod, and the kubelet logs `MountVolume.NodeExpandVolume succeeded`.

**Why:** the node phase runs in the **kubelet** while it mounts the volume for a pod. It calls `NodeExpandVolume`, sets `status.capacity`, and clears the condition. With no pod on any node, there is nothing to run it. If the condition doesn't clear, look at the pod before you look at the storage.

### 6. Read both phases in the logs

```sh
kubectl -n kube-system logs -l component=kube-controller-manager --tail=200 | grep -i 'resize\|expand'
kubectl logs csi-hostpathplugin-0 -c csi-resizer --tail=50
```

:white_check_mark: **Expect:** the kube-controller-manager only says it is waiting for an external controller. The `csi-resizer` log shows the `ControllerExpandVolume` call and the size it set.

### 7. Ask for more than the store allows, then back out

The hostpath driver refuses any volume larger than its `--max-volume-size` (1Ti by default).

```sh
kubectl patch pvc vol8 -p '{"spec":{"resources":{"requests":{"storage":"2Ti"}}}}'
kubectl describe pvc vol8 | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** a `VolumeResizeFailed` warning event with an `OutOfRange` error. The loop shows `alloc=2Ti {"storage":"ControllerResizeInfeasible"}` and a `ControllerResizeError` condition. `cap` stays `2Gi`.

Now reduce the request. Try exactly the current capacity first, then one step above it:

```sh
kubectl patch pvc vol8 -p '{"spec":{"resources":{"requests":{"storage":"2Gi"}}}}'
kubectl patch pvc vol8 -p '{"spec":{"resources":{"requests":{"storage":"3Gi"}}}}'
```

:white_check_mark: **Expect:**

- The `2Gi` patch is refused: `field can not be less than status.capacity`.
- The `3Gi` patch is accepted. The resizer retries with 3Gi, and because the pod is running, the kubelet finishes the node phase online. The loop ends at `3Gi cap=3Gi alloc=3Gi`, with no status and no condition.

**Why:** shrinking a volume is still not supported. The rule allows a smaller *request* only while it stays above `status.capacity`, the size you really have. The recovery works because the requested size (`spec`), the size being worked on (`allocatedResources`) and the real size (`status.capacity`) are tracked separately, and `allocatedResourceStatuses` says which phase each one is in.

## Takeaway

> The controller phase (the `csi-resizer` sidecar) sets `FileSystemResizePending`; the node phase (the kubelet, with a pod using the volume) clears it.

## Write down

- [ ] Which phase sets and which clears the condition, cited from what you saw. [Checklist item](../../phases/08-storage.md#checklist).
- [ ] What the node phase needs from the pod, and what the PVC looked like while it waited.
- [ ] Why `2Gi` was refused and `3Gi` was allowed in step 7.

??? question "Check yourself"
    After step 4, the PV says 2Gi and the PVC says 1Gi. Which one is right?

    ??? success "Answer"
        Both, about different things. The PV records the size of the volume in the storage system, which the controller phase already grew. The PVC's `status.capacity` records the size the consumer can use, and that waits for the filesystem to grow on a node.

## Clean up

Nothing to remove. Leave `vol8` (3Gi) and `writer` up for [snapshots](10-snapshot-and-restore.md).
