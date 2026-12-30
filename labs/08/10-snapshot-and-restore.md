<a id="snapshot-and-restore"></a>
# Snapshot a volume, destroy the source, restore from it

!!! abstract "At a glance"
    **You will build:** a PVC restored from a `VolumeSnapshot` after its source PVC was deleted, with the data intact.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [expansion](09-expansion-two-phase.md), with the hostpath driver, PVC `vol8` (3Gi) and pod `writer` running. Run the commands on `pair-cp`, where [lab 7](07-volume-to-mount-trace.md) left the `~/csi-driver-host-path` checkout.

    **Keep it running:** the snapshot CRDs and controller, `vol8-snap`, `vol8-restored` and `reader`, for [the finalizer deadlock](11-finalizer-deadlock.md).

## Why this matters

Snapshots are **not** in-tree. They are CRDs plus an out-of-tree controller, the shape you built in [P4](../../phases/04-controllers.md), and that is the point of doing them right after reading KEP-177. They repeat the PV/PVC split: one namespaced object, one cluster-scoped object, and a class in front of both.

## Steps

### 1. Write identifiable data into `vol8`

```sh
kubectl exec writer -- sh -c 'echo "snap-me $(date +%s)" > /data/marker; cat /data/marker'
```

:white_check_mark: **Expect:** one line such as `snap-me 1767100000`. Note it; you check for it after the restore.

### 2. Install the snapshot CRDs and the driver's snapshot class

[Lab 7](07-volume-to-mount-trace.md) removed `csi-hostpath-snapshotclass.yaml` before running the driver's deploy script, because the CRDs didn't exist yet. Install the CRDs, then restore that file from the checkout and apply it:

```sh
git clone --depth 1 -b v8.7.1 https://github.com/kubernetes-csi/external-snapshotter.git ~/external-snapshotter
kubectl kustomize ~/external-snapshotter/client/config/crd | kubectl create -f -
kubectl get crd | grep '^volumesnapshot'
cd ~/csi-driver-host-path
git checkout -- deploy/kubernetes-1.35/hostpath/csi-hostpath-snapshotclass.yaml
kubectl apply -f deploy/kubernetes-1.35/hostpath/csi-hostpath-snapshotclass.yaml
kubectl get volumesnapshotclass
```

:white_check_mark: **Expect:** three CRDs (`volumesnapshotclasses`, `volumesnapshotcontents`, `volumesnapshots`; the kustomization also adds three `volumegroupsnapshot…` CRDs), and the class `csi-hostpath-snapclass` with driver `hostpath.csi.k8s.io` and `deletionPolicy: Delete`.

:warning: **If the `csi-snapshotter` container still logs errors about `VolumeSnapshotContent`** after the CRDs exist, restart the plugin pod: `kubectl delete pod csi-hostpathplugin-0`.

### 3. Take a snapshot before any controller is running

```sh
kubectl apply -f - <<'EOF'
apiVersion: snapshot.storage.k8s.io/v1
kind: VolumeSnapshot
metadata: {name: vol8-snap}
spec:
  volumeSnapshotClassName: csi-hostpath-snapclass
  source: {persistentVolumeClaimName: vol8}
EOF
sleep 20; kubectl get volumesnapshot,volumesnapshotcontent
```

:white_check_mark: **Expect:** `vol8-snap` exists but `READYTOUSE` is empty and there is no `VolumeSnapshotContent`.

**Why:** a CRD only stores objects. Nothing acts on them until a controller watches them.

### 4. Install the snapshot controller

```sh
kubectl kustomize ~/external-snapshotter/deploy/kubernetes/snapshot-controller | kubectl create -f -
kubectl -n kube-system scale deploy snapshot-controller --replicas=1
kubectl -n kube-system rollout status deploy snapshot-controller
```

**Notice what you just installed:** CRDs plus a controller watching them, the shape you built in [P4](../../phases/04-controllers.md). The upstream manifest runs two replicas with leader election; one is enough on a 2048MB worker.

:white_check_mark: **Expect:** one `snapshot-controller` pod `Running` in `kube-system`.

### 5. Watch the snapshot become ready

```sh
kubectl get volumesnapshot,volumesnapshotcontent -o wide
kubectl describe volumesnapshot vol8-snap | sed -n '/Status/,$p'
kubectl logs csi-hostpathplugin-0 -c csi-snapshotter --tail=20
```

:white_check_mark: **Expect:** `vol8-snap` `READYTOUSE true`, `RESTORESIZE 3Gi`, bound to a `VolumeSnapshotContent` named `snapcontent-<uid>`. The `csi-snapshotter` sidecar logged a `CreateSnapshot` call.

**Why:** two controllers split the work, as with PVs. The snapshot controller creates the cluster-scoped content object for your namespaced request. The `csi-snapshotter` sidecar beside the driver calls `CreateSnapshot` for that content.

### 6. Delete the source PVC

Delete the pod first. A PVC that a pod still uses waits on its finalizer, which is [the next lab](11-finalizer-deadlock.md).

```sh
kubectl delete pod writer
kubectl delete pvc vol8
kubectl get pvc,pv
kubectl get volumesnapshot,volumesnapshotcontent
```

:white_check_mark: **Expect:** `vol8` and its PV are gone (the class reclaims with `Delete`). `vol8-snap` and its content are still there and still `READYTOUSE true`.

### 7. Restore into a new PVC

The request must be at least the snapshot's `RESTORESIZE` (3Gi). A smaller one fails with `requested volume size … is less than the size … for the source snapshot`.

```sh
kubectl apply -f - <<'EOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: vol8-restored}
spec:
  storageClassName: csi-hostpath-sc
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 3Gi}}
  dataSource:
    apiGroup: snapshot.storage.k8s.io
    kind: VolumeSnapshot
    name: vol8-snap
---
apiVersion: v1
kind: Pod
metadata: {name: reader}
spec:
  containers:
  - name: reader
    image: busybox:1.37
    command: [sh, -c, 'cat /data/marker; tail -1 /data/log; sleep 3600']
    volumeMounts: [{name: data, mountPath: /data}]
  volumes:
  - name: data
    persistentVolumeClaim: {claimName: vol8-restored}
EOF
kubectl wait --for=condition=Ready pod/reader
kubectl logs reader
```

:white_check_mark: **Expect:** `vol8-restored` `Bound` to a new PV, and `reader` prints the same `snap-me` line from step 1, followed by the last log line written before the snapshot.

## Takeaway

> `VolumeSnapshot` / `VolumeSnapshotContent` / `VolumeSnapshotClass` is PVC / PV / StorageClass again, built from CRDs and out-of-tree controllers.

## Write down

- [ ] The object triple (`VolumeSnapshot` / `VolumeSnapshotContent` / `VolumeSnapshotClass`) mapped onto the PVC / PV / StorageClass triple.
- [ ] Where the analogy breaks. For example, the snapshot outlived the PVC it came from, and a restore is a new PVC, not a rebind.
- [ ] What `vol8-snap` did between steps 3 and 4, and why.

## Clean up

Nothing to remove. Leave it up for [the finalizer deadlock](11-finalizer-deadlock.md).

??? info "Resource notes"
    This lab adds the snapshot CRDs and the snapshot controller, a controller Deployment the phase's original costing did not include. It is small, but take [a memory request from `kubectl top`](../../strands/build-mechanics.md#sizing) for it the way you would for your own work:

    ```sh
    kubectl -n kube-system top pod -l app.kubernetes.io/name=snapshot-controller
    ```
