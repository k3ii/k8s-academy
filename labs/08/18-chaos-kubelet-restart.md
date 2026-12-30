<a id="chaos-kubelet-restart"></a>
# Chaos drill 8.C6 — restart the kubelet with mounts held

!!! abstract "At a glance"
    **You will learn:** what volume reconstruction recovers after a kubelet restart and what it cannot, and why KEP-3756 changed it.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [8.C5](17-chaos-disk-fill.md), with your driver deployed and `local-path-provisioner` installed (from [lab 4](04-delayed-binding-observed.md)). You need [6.C2](../06/22-6c2-the-kubelet-stops-the-pods-do-not.md)'s result: the kubelet isn't in the containers' data path.

## Why this matters

This is [drill 8.C6](../../phases/08-storage.md#chaos). The kubelet keeps its volume state in memory: a desired state of the world and an actual state of the world. A restart throws the actual state away, and the kubelet must rebuild it from what is on disk. That rebuild is **reconstruction**. Before KEP-3756 (GA in 1.30), the kubelet reconstructed only volumes whose pods had vanished from the API while it was down. Now it scans every pod directory at startup, adds every volume it finds as *uncertain*, and fills the gaps from the node's status in the API.

## Setup

### 1. Put pods on both kinds of volume

```sh
kubectl create ns c6
TOYSC='<your driver StorageClass>'
for p in toy:$TOYSC local:local-path; do
sc=${p%%:*}
kubectl apply -f - <<EOF
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: data-$sc, namespace: c6}
spec:
  storageClassName: ${p#*:}
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 1Gi}}
---
apiVersion: v1
kind: Pod
metadata: {name: on-$sc, namespace: c6}
spec:
  nodeSelector: {kubernetes.io/hostname: pair-worker}
  containers:
  - name: c
    image: debian:trixie-slim
    command: ["sleep", "infinity"]
    resources: {requests: {memory: 8Mi}}
    volumeMounts: [{name: data, mountPath: /data}]
  volumes:
  - name: data
    persistentVolumeClaim: {claimName: data-$sc}
EOF
done
kubectl -n c6 get pods -o wide
kubectl -n c6 get pods -o custom-columns=NAME:.metadata.name,UID:.metadata.uid
```

:white_check_mark: **Expect:** `on-toy` and `on-local` both `Running` on `pair-worker`. Keep the UIDs; the kubelet's directories are named after them.

## Steps

### 1. Record the mount tree and the pod-to-volume mapping

```sh
ssh zain@10.10.10.131 'findmnt -rn -o TARGET,SOURCE,FSTYPE | grep /var/lib/kubelet | sort > /tmp/before; cat /tmp/before'
ssh zain@10.10.10.131 'sudo ls /var/lib/kubelet/pods/*/volumes/'
kubectl get node pair-worker -o jsonpath='{.status.volumesInUse}{"\n"}'
ssh zain@10.10.10.131 'sudo crictl ps --name c'
```

:white_check_mark: **Expect:**

- For `on-toy`: a line under `/var/lib/kubelet/pods/<uid>/volumes/kubernetes.io~csi/<pv>/mount`, and, if your `NodeStageVolume` mounts anything, one under `/var/lib/kubelet/plugins/kubernetes.io/csi/<driver>/<hash>/globalmount`.
- For `on-local`: **no** line of its own, only its `kube-api-access` token mount. A `local-path` PV is a `hostPath` volume. The kubelet doesn't mount it; the runtime bind-mounts the directory straight into the container.
- Your driver's volume in `volumesInUse`.
- Two containers named `c`. Note their IDs.

### 2. Restart the kubelet

```sh
kubectl get nodes -w
ssh zain@10.10.10.131 'date +%T; sudo systemctl restart kubelet; sleep 30; findmnt -rn -o TARGET,SOURCE,FSTYPE | grep /var/lib/kubelet | sort > /tmp/after; diff /tmp/before /tmp/after && echo SAME'
ssh zain@10.10.10.131 'sudo crictl ps --name c'
```

:white_check_mark: **Expect:**

- The node stays `Ready`, or flips to `NotReady` for a few seconds at most. Record which.
- Both containers keep running, with the same container IDs as before. The kubelet isn't in their execution path.
- `SAME`. Nothing was unmounted or remounted.

### 3. Read what the kubelet rebuilt

```sh
ssh zain@10.10.10.131 'sudo journalctl -u kubelet --since "-5min" | grep -iE "reconstruct|uncertain|orphan"'
```

:white_check_mark: **Expect:** lines such as `Volume is marked as uncertain and added into the actual state`, then `Volume reconstruction finished`. These are logged at verbosity 2. If you see nothing, your kubelet runs at a lower verbosity; check with `ps -o args= -C kubelet`.

**Why "uncertain":** the pod directory tells the kubelet a volume was mounted, but not every detail. The device path and whether the driver needs attach are not on disk. The kubelet marks the volume uncertain, fills those from `node.status` once the API answers, and re-runs the idempotent mount calls for pods it still wants.

### 4. Restart the kubelet while a pod's volume is still mounted and the API has forgotten the pod

Stop the kubelet, remove the pod from the API behind its back, then start the kubelet:

```sh
ssh zain@10.10.10.131 'date +%T; sudo systemctl stop kubelet'
kubectl -n c6 delete pod on-toy --grace-period=0 --force
ssh zain@10.10.10.131 'sudo crictl ps --name c; findmnt -rn -o TARGET | grep kubernetes.io~csi'
ssh zain@10.10.10.131 'date +%T; sudo systemctl start kubelet'
```

:white_check_mark: **Expect:** while the kubelet is down, `on-toy`'s container still runs and its CSI mount is still there, though the pod is gone from the API. After the start, within a minute, the kubelet kills the orphaned container. Reconstruction finds the volume in the pod's directory, and the kubelet calls your driver's `NodeUnpublishVolume` and `NodeUnstageVolume` to clean it up.

**Why:** this is the case reconstruction exists for. Nothing in the API says the volume should be unmounted, because the pod is gone. The kubelet's only record is the directory on disk.

### 5. Look for orphaned pod directories

```sh
ssh zain@10.10.10.131 'sudo ls /var/lib/kubelet/pods/'
kubectl get pods -A -o custom-columns=UID:.metadata.uid --no-headers | sort
kubectl -n academy-build logs -l app=toy-csi-node -c toy-csi --tail=50 | grep -iE "unpublish|unstage"
```

:white_check_mark: **Expect:** every directory under `/var/lib/kubelet/pods/` matches a live pod UID, and `on-toy`'s UID is gone. Your driver logged the unpublish and unstage calls. If a directory lingers, check the kubelet log for `orphaned pod` lines: the kubelet removes an orphan's directory only once nothing is mounted under it.

## Takeaway

> A kubelet restart leaves containers and mounts untouched. The kubelet rebuilds its actual state from the pod directories on disk, and fills in what the disk can't tell it from the API.

## Write down

- [ ] What survived the restart and what did not, from your before/after mount trees.
- [ ] One sentence on why the desired/actual-state-of-world split makes this recoverable at all.
- [ ] What step 4 shows that step 2 doesn't.

## Clean up

```sh
kubectl delete ns c6
```

Leave the cluster up for [8.C4](19-chaos-node-loss.md), which ends the phase's cluster.
