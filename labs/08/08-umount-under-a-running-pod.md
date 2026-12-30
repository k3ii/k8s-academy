<a id="umount-under-a-running-pod"></a>
# Unmount a volume out from under a running pod

!!! abstract "At a glance"
    **You will learn:** what happens when the host loses a pod's volume mount. The container keeps running and keeps its data, because it holds its own copy of the mount. The host's view goes empty, no event fires, and the kubelet never repairs it. Two mount namespaces now disagree, and that is why a CSI node plugin needs `mountPropagation: Bidirectional`.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [the mount trace](07-volume-to-mount-trace.md). Have lab 7's two paths and arrow diagram open. You need lab 7's `csi-driver-host-path` and `csi-hostpath-sc`. Lab 7's `trace-*` objects can stay; this lab uses its own pod, so you can break its mount freely.

    **Keep it running:** the CSI hostpath driver, PVC `vol8` and pod `writer`. [Expansion](09-expansion-two-phase.md) and [snapshots](10-snapshot-and-restore.md) use them.

## Why this matters

[Lab 7](07-volume-to-mount-trace.md) traced a volume down to one mount line on the node. Here you remove that line by hand and watch who notices. The answer is: nobody. This is the mount-namespace lesson from [P0](../../phases/00-linux-primitives.md) with real consequences. A mount made or removed in one namespace is invisible in another unless propagation carries it across.

## Setup

### 1. Check that lab 7's CSI driver is still running

`local-path` from [lab 4](04-delayed-binding-observed.md) is not a CSI driver, so it has no CSI paths to break. [Lab 7](07-volume-to-mount-trace.md) installed `csi-driver-host-path` and the class `csi-hostpath-sc`. On `pair-cp`:

```sh
kubectl get csidriver hostpath.csi.k8s.io
kubectl get sc csi-hostpath-sc
kubectl get pod csi-hostpathplugin-0 -o wide
```

:white_check_mark: **Expect:** the driver and the class exist (`ALLOWVOLUMEEXPANSION true`), and `csi-hostpathplugin-0` is `7/7 Running` on `pair-worker`.

:warning: **If any of them is missing,** redo [lab 7](07-volume-to-mount-trace.md)'s setup first.

### 2. Start a pod that writes once a second

Keep `vol8.yaml`; step 6 and later labs reapply it.

```sh
cat > vol8.yaml <<'EOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: vol8}
spec:
  storageClassName: csi-hostpath-sc
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 1Gi}}
---
apiVersion: v1
kind: Pod
metadata: {name: writer}
spec:
  containers:
  - name: writer
    image: busybox:1.37
    command: [sh, -c, 'i=0; while true; do i=$((i+1)); echo "$i $(date +%T)" >> /data/log; echo "tick $i files=$(ls /data | wc -l) lines=$(wc -l < /data/log)"; sleep 1; done']
    volumeMounts: [{name: data, mountPath: /data}]
  volumes:
  - name: data
    persistentVolumeClaim: {claimName: vol8}
EOF
kubectl apply -f vol8.yaml
kubectl wait --for=condition=Ready pod/writer
kubectl logs writer --tail=3
```

:white_check_mark: **Expect:** `writer` is `Running` on `pair-worker`, and each log line shows `lines=` one higher than the last.

## Steps

### 1. Find the publish path and the staging path

```sh
kubectl get pod writer -o jsonpath='{.metadata.uid}{"\n"}'
kubectl get pv $(kubectl get pvc vol8 -o jsonpath='{.spec.volumeName}') -o jsonpath='{.metadata.name} {.spec.csi.volumeHandle}{"\n"}'
ssh zain@10.10.10.131
findmnt -R /var/lib/kubelet | grep csi
echo -n '<volumeHandle>' | sha256sum
ls -d /var/lib/kubelet/plugins/kubernetes.io/csi/hostpath.csi.k8s.io/*/globalmount
```

:white_check_mark: **Expect:**

- One mount line at `/var/lib/kubelet/pods/<uid>/volumes/kubernetes.io~csi/<pv>/mount` (the **publish** path). Its source ends in `[/var/lib/csi-hostpath-data/<volumeHandle>]`: a bind mount of the driver's data directory.
- A staging directory `/var/lib/kubelet/plugins/kubernetes.io/csi/hostpath.csi.k8s.io/<sha256 of the handle>/globalmount` that exists but has **nothing mounted** on it.

**Why:** the kubelet names the staging directory and creates it. What goes there is up to the driver. The hostpath driver advertises `STAGE_UNSTAGE_VOLUME`, but its `NodeStageVolume` only records state. A driver for block devices would format and mount the device there.

### 2. Watch the writer and the kubelet

Leave these running in two more terminals:

```sh
kubectl logs -f writer
ssh zain@10.10.10.131 "sudo journalctl -u kubelet -f | grep -i 'mount\|orphan\|reconstruct'"
```

:white_check_mark: **Expect:** a tick every second in the first terminal, and the kubelet terminal quiet.

### 3. Unmount the publish path on the node

On the worker, with your UID and PV name:

```sh
sudo umount /var/lib/kubelet/pods/<uid>/volumes/kubernetes.io~csi/<pv>/mount
findmnt -R /var/lib/kubelet | grep csi
ls -la /var/lib/kubelet/pods/<uid>/volumes/kubernetes.io~csi/<pv>/mount
sudo tail -3 /var/lib/csi-hostpath-data/<volumeHandle>/log
```

:white_check_mark: **Expect:**

- `umount` succeeds. `findmnt` shows no CSI mount any more, and the publish directory on the host is empty.
- The writer doesn't notice. Its ticks continue, `lines=` keeps rising, and the newest lines keep appearing in the driver's data directory.
- `kubectl exec writer -- tail -3 /data/log` shows the same lines.

**Why:** the container's mount namespace got its own copy of the bind mount when it started. The kubelet asks for private propagation (`mountPropagation: None`) for ordinary volumes, so an unmount on the host never reaches that copy. The pod and the node now disagree about what is mounted.

### 4. Time how long the kubelet takes to notice

Wait five minutes. Don't restart anything.

```sh
kubectl describe pod writer | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** no event, no kubelet log line, and no new mount. The kubelet never notices.

**Why:** the kubelet's volume manager records the volume as mounted in its *actual state of the world* and trusts that record. It calls `NodePublishVolume` again only for drivers that set `requiresRepublish: true` in their `CSIDriver` object, and this driver doesn't. The record is rebuilt from disk only when the kubelet restarts, which is [drill 8.C6](18-chaos-kubelet-restart.md).

### 5. Unmount the staging path

With the pod still running:

```sh
sudo umount /var/lib/kubelet/plugins/kubernetes.io/csi/hostpath.csi.k8s.io/*/globalmount
```

:white_check_mark: **Expect:** `umount: …/globalmount: not mounted.` Nothing changes for the pod.

**Why:** with this driver there is nothing at the staging path to remove. With a driver that mounts a device there, the publish path would still be a separate bind mount, so a running container would also carry on. The damage would show at the next publish on that node.

### 6. Repair it the only way that works

Recreate the pod. Teardown calls `NodeUnpublishVolume` on a path that is no longer a mount; the hostpath driver skips the unmount and removes the directory. The new pod gets a fresh publish.

```sh
kubectl delete pod writer
kubectl apply -f vol8.yaml
kubectl wait --for=condition=Ready pod/writer
kubectl logs writer --tail=1
ssh zain@10.10.10.131 'findmnt -R /var/lib/kubelet | grep csi'
```

:white_check_mark: **Expect:** a new pod UID with a new publish mount line. The first `lines=` count continues from before the delete, so no write was lost while the host had no mount.

**Why:** the writes always went to the driver's data directory through the container's own mount. Only the host's view was broken.

## Takeaway

> A volume mount lives in mount namespaces, not in the API. If two namespaces disagree, the kubelet keeps trusting its own record, and nothing tells you.

That is why the CSI node DaemonSet needs `mountPropagation: Bidirectional`. The driver makes its mounts inside its own container, and they must propagate out to the host so the kubelet and the container runtime see them. You build that in [lab 13](13-csi-driver-in-cluster.md).

## Write down

- [ ] How long you watched, and what the kubelet did (nothing, and no log line marked it).
- [ ] What the container saw after the unmount, and why it differs from what the host saw.
- [ ] One sentence connecting this to `mountPropagation`. [The checklist asks you to defend that field](../../phases/08-storage.md#checklist).

??? question "Check yourself"
    Which `CSIDriver` field would make the kubelet call `NodePublishVolume` again for a mounted volume, and why is it off for most drivers?

    ??? success "Answer"
        `requiresRepublish: true`. The kubelet then republishes periodically. It exists for volumes whose content changes, such as short-lived credentials. For ordinary storage it would mean a constant stream of extra calls.

## Clean up

Nothing to remove. Leave the hostpath driver, `vol8` and `writer` up for [expansion](09-expansion-two-phase.md).
