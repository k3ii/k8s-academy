<a id="volume-to-mount-trace"></a>
# Follow one volume down to a mount line

!!! abstract "At a glance"
    **You will learn:** to follow one PVC down to a line in the node's mount table, naming the component responsible at every hop, and to find the staging and publish paths for your own volume.

    **You will build:** an arrow diagram from PVC to a `mount` line on the node. **This diagram is a required input to [the capstone](../../phases/08-storage.md#capstone)**, [lab 8](08-umount-under-a-running-pod.md) breaks the mount it traces, and the checklist asks you to redraw it from memory in five minutes. You also install `csi-driver-host-path`, so that there is a CSI volume to trace.

    **Before you start:** answer [Module 8.4's reading question](../../phases/08-storage.md#m8-4) on the attach/detach reconcile period, and have module 8.1's answer on which CSI call happens per node and which per pod. [`pair`](../../strands/lab-topologies.md#pair), continued from [the Pending drill](06-four-ways-a-pvc-stays-pending.md).

    **Keep it running:** `pair`, the driver, `trace-pvc` and both pods. [Lab 8](08-umount-under-a-running-pod.md) breaks this exact mount.

## Why this matters

Everything in this phase ends in a mount. When a pod is stuck in `ContainerCreating`, or sees an empty directory, you need to know which component owns which path on the node, and which of them the API can see. Only the attach step has an API object. Stage and publish exist only on the node.

## Setup

### 1. Install `csi-driver-host-path`

`local-path` is not a CSI driver: its PVs are plain `hostPath`, so there is no CSI path to trace. `csi-driver-host-path` is the canonical toy CSI driver. On `pair-cp`:

```sh
sudo apt-get install -y git
git clone --depth 1 --branch v1.19.0 https://github.com/kubernetes-csi/csi-driver-host-path.git ~/csi-driver-host-path
cd ~/csi-driver-host-path
rm deploy/kubernetes-1.35/hostpath/csi-hostpath-snapshotclass.yaml
deploy/kubernetes-1.35/deploy.sh
kubectl get pods -o wide
kubectl get csidriver
```

:white_check_mark: **Expect:** the script finishes after its StatefulSets are ready. `csi-hostpathplugin-0` is `Running`, 7/7, on `pair-worker`. `get csidriver` shows `hostpath.csi.k8s.io` with `ATTACHREQUIRED` `true`.

**Why remove the snapshot class file:** the script applies every file in that directory, and a `VolumeSnapshotClass` needs the snapshot CRDs, which [lab 10](10-snapshot-and-restore.md) installs. Without them the script stops at that file.

:warning: **If the `csi-snapshotter` container logs errors about `VolumeSnapshotContent`,** that is the same missing CRDs. It does not affect this lab.

### 2. Create a StorageClass for it

```sh
cat <<'EOF' | kubectl apply -f -
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata: {name: csi-hostpath-sc}
provisioner: hostpath.csi.k8s.io
reclaimPolicy: Delete
volumeBindingMode: Immediate
allowVolumeExpansion: true
EOF
```

:white_check_mark: **Expect:** `storageclass.storage.k8s.io/csi-hostpath-sc created`.

## Steps

### 1. Deploy a pod with a dynamically provisioned PVC

On `pair-cp`:

```sh
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: trace-pvc}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: csi-hostpath-sc
  resources: {requests: {storage: 1Gi}}
---
apiVersion: v1
kind: Pod
metadata: {name: trace-a}
spec:
  containers:
  - name: app
    image: busybox:1.37
    command: [sh, -c, 'sleep infinity']
    volumeMounts: [{name: data, mountPath: /data}]
  volumes:
  - name: data
    persistentVolumeClaim: {claimName: trace-pvc}
EOF
kubectl get pvc trace-pvc
kubectl get pod trace-a -o wide
kubectl get pod trace-a -o jsonpath='{.metadata.uid}{"\n"}'
```

:white_check_mark: **Expect:** `trace-pvc` is `Bound` to a `pvc-<uid>` PV. `trace-a` is `Running` on `pair-worker`. Note the PV name and the pod UID.

### 2. Find the staging and publish paths on the worker

```sh
ssh zain@10.10.10.131
findmnt -R /var/lib/kubelet | grep -B2 -A2 csi
sudo ls -la /var/lib/kubelet/plugins/kubernetes.io/csi/hostpath.csi.k8s.io/*/          # staging
sudo ls /var/lib/kubelet/pods/*/volumes/kubernetes.io~csi/*/mount                      # publish
```

:white_check_mark: **Expect:**

- One mount at `/var/lib/kubelet/pods/<trace-a uid>/volumes/kubernetes.io~csi/<pv>/mount`. Its source is the node's root disk with `[/var/lib/csi-hostpath-data/<volume-id>]`: a bind mount of the driver's data directory.
- One staging directory, `/var/lib/kubelet/plugins/kubernetes.io/csi/hostpath.csi.k8s.io/<hash>/`, holding `globalmount` and `vol_data.json`. `globalmount` is empty, and `findmnt` shows no mount on it.

**Why the staging path holds no mount:** the kubelet always creates it and calls `NodeStageVolume`, because the driver advertises `STAGE_UNSTAGE_VOLUME`. This driver's stage step only records the path. A real block driver formats and mounts the device at `globalmount` once per node, and its publish step bind-mounts from there.

### 3. Say the relationship out loud

Before reading on, say what the two paths are to each other, in terms of `NodeStageVolume` and `NodePublishVolume`.

:white_check_mark: **Expect:** staging is per volume per node, made once by `NodeStageVolume`. Publish is per pod, made by `NodePublishVolume`, and is the path the runtime bind-mounts into the container.

### 4. Add a second pod on the same volume

`ReadWriteOnce` means one *node*, not one pod, so a second pod on the same node may share it. On `pair-cp`:

```sh
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: Pod
metadata: {name: trace-b}
spec:
  containers:
  - name: app
    image: busybox:1.37
    command: [sh, -c, 'sleep infinity']
    volumeMounts: [{name: data, mountPath: /data}]
  volumes:
  - name: data
    persistentVolumeClaim: {claimName: trace-pvc}
EOF
kubectl get pods -o wide
```

Then on the worker:

```sh
findmnt -R /var/lib/kubelet | grep csi
sudo ls /var/lib/kubelet/plugins/kubernetes.io/csi/hostpath.csi.k8s.io/
```

:white_check_mark: **Expect:** `trace-b` is `Running` on `pair-worker`. There are now two publish mounts, one under each pod's UID, with the same source. There is still one staging directory.

### 5. Look from inside the container

On the worker (install `jq` first if it is missing):

```sh
sudo apt-get install -y jq
pod=$(sudo crictl pods -q --name trace-a)
cid=$(sudo crictl ps -q --name app --pod $pod)
pid=$(sudo crictl inspect $cid | jq .info.pid)
sudo nsenter -t $pid -m findmnt /data
```

:white_check_mark: **Expect:** `/data` with the same source as `trace-a`'s publish mount, `[/var/lib/csi-hostpath-data/<volume-id>]`. Nothing in the container's view mentions `globalmount`.

**Why:** the runtime bind-mounts the publish path into the container's mount namespace. The container sees the publish side and never the staging side.

### 6. Find the one record the API keeps

On `pair-cp`:

```sh
kubectl get volumeattachment -o wide
```

:white_check_mark: **Expect:** one `VolumeAttachment`, attacher `hostpath.csi.k8s.io`, your PV, node `pair-worker`, `ATTACHED` `true`. Still one, with two pods.

**Why:** the attach/detach controller creates one `VolumeAttachment` per volume per node, because the `CSIDriver` says `attachRequired`. `csi-attacher` then marks it attached; this driver has no real attach step, so the sidecar does it without a `ControllerPublishVolume` call. Nothing in the API represents the stage or the publishes.

### 7. Watch the kubelet do it

On the worker, keep a kubelet log open while you delete and re-create `trace-b` from `pair-cp`:

```sh
sudo journalctl -u kubelet -f | grep -i 'volume\|mount'
```

:white_check_mark: **Expect:** the publish mount for `trace-b` disappears and comes back. The kubelet's log lines for it are few at kubeadm's default verbosity; `findmnt` is the stronger evidence.

### 8. Draw the diagram

Draw an arrow diagram from PVC to mount line. Name the component at every hop: PVC → PV controller hands off → `csi-provisioner` calls `CreateVolume` → PV → scheduler places the pod → attach/detach controller creates the `VolumeAttachment` → `csi-attacher` → kubelet volume manager → `NodeStageVolume` (`globalmount`) → `NodePublishVolume` (`pods/<uid>/…/mount`) → runtime bind-mounts into the container. Write the literal paths from steps 2 and 4 next to the last three hops.

:white_check_mark: **Expect:** one diagram with every hop named and your two real paths on it, kept for the capstone and [lab 8](08-umount-under-a-running-pod.md).

## Takeaway

> Attach is per node and visible in the API. Stage is per node, publish is per pod, and both exist only in the node's mount table.

## Write down

- [ ] The diagram.
- [ ] The literal staging and publish paths for your volume.
- [ ] One sentence on why `VolumeAttachment` stayed at one when you added a pod.

## Clean up

Nothing. Leave `pair`, the driver, `csi-hostpath-sc`, `trace-pvc`, `trace-a` and `trace-b` up. [Lab 8](08-umount-under-a-running-pod.md) breaks this exact mount.
