<a id="chaos-detach-failure"></a>
# Chaos drill 8.C3 — make your own driver refuse to unstage

!!! abstract "At a glance"
    **You will learn:** where the retry loop for a failed unstage lives, how often it retries, and what a `VolumeAttachment` looks like while the volume is stuck.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [8.C2](15-chaos-io-errors.md), with your driver from [the in-cluster driver](13-csi-driver-in-cluster.md) deployed. Have [module 8.4's reading answer](../../phases/08-storage.md#m8-4) to hand.

## Why this matters

This is [drill 8.C3](../../phases/08-storage.md#chaos). No chaos tool can make a CSI driver fail one specific RPC. **The fault is a flag in your own code**, which is why this drill is here and not in the catalogue. A stuck unstage is how a volume gets pinned to a node: the pod is gone, and the volume still isn't free. [8.C4](19-chaos-node-loss.md) builds on the same timers.

## Setup

### 1. Add a `--fail-unstage` flag to your driver

In `cmd/toy-csi`, add a flag that makes `NodeUnstageVolume` return `codes.Internal`. The shape, adapted to your own types:

```go
// cmd/toy-csi/main.go
failUnstage := flag.Bool("fail-unstage", false, "make NodeUnstageVolume return Internal (drill 8.C3)")
// pass *failUnstage into your node server

// internal/node
func (s *Server) NodeUnstageVolume(ctx context.Context, req *csi.NodeUnstageVolumeRequest) (*csi.NodeUnstageVolumeResponse, error) {
	if s.failUnstage {
		return nil, status.Error(codes.Internal, "fail-unstage is set: refusing to unstage")
	}
	// ... the real unstage
}
```

Build the image and push it as in [lab 13](13-csi-driver-in-cluster.md). Don't set the flag yet.

:white_check_mark: **Expect:** `csi-sanity` still passes with the flag off, and the new image is in `forge`'s registry.

### 2. Check whether your driver uses attach

```sh
kubectl get csidriver -o custom-columns=NAME:.metadata.name,ATTACH:.spec.attachRequired
```

:white_check_mark: **Expect:** `ATTACH` is `true`. Then the attach/detach controller creates a `VolumeAttachment` for every volume it attaches, and this drill can watch it.

:warning: **If `ATTACH` is `false`:** no `VolumeAttachment` will ever exist for your driver, and the stuck state shows only in the node's `status.volumesInUse`. The drill still works; skip the `VolumeAttachment` parts.

## Steps

### 1. Confirm a normal teardown works, with the flag off

```sh
kubectl create ns c3
kubectl apply -f - <<'EOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: data, namespace: c3}
spec:
  storageClassName: <your driver's StorageClass>
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 1Gi}}
---
apiVersion: v1
kind: Pod
metadata: {name: holder, namespace: c3}
spec:
  containers:
  - name: c
    image: debian:trixie-slim
    command: ["sleep", "infinity"]
    resources: {requests: {memory: 8Mi}}
    volumeMounts: [{name: data, mountPath: /data}]
  volumes:
  - name: data
    persistentVolumeClaim: {claimName: data}
EOF
kubectl -n c3 wait --for=condition=Ready pod/holder
ssh zain@10.10.10.131 'sudo ls -d /var/lib/kubelet/plugins/kubernetes.io/csi/*/*/globalmount'
kubectl get volumeattachment
kubectl -n c3 delete pod holder
ssh zain@10.10.10.131 'sudo ls -d /var/lib/kubelet/plugins/kubernetes.io/csi/*/*/globalmount'
kubectl get volumeattachment
```

:white_check_mark: **Expect:** while the pod runs, one `globalmount` staging directory and one `VolumeAttachment` with `ATTACHED` `true`. After the delete, both are gone within a few seconds.

### 2. Turn the fault on, then delete the pod

Re-create the pod, then redeploy the node DaemonSet with the flag. Use your DaemonSet's name, and change the container index if `toy-csi` is not the first container:

```sh
# re-apply the Pod from step 1, then:
kubectl -n c3 wait --for=condition=Ready pod/holder
kubectl -n academy-build patch ds toy-csi-node --type=json \
  -p '[{"op":"add","path":"/spec/template/spec/containers/0/args/-","value":"--fail-unstage"}]'
kubectl -n academy-build rollout status ds toy-csi-node
date +%T; kubectl -n c3 delete pod holder
```

:white_check_mark: **Expect:** the delete returns, and the pod is gone from the API.

**Why the pod still goes:** unpublishing the pod's own bind mount succeeded. Unstaging is per node, not per pod, so the pod's deletion doesn't wait for it.

### 3. Watch the retry loop from three places

One terminal each:

```sh
kubectl -n academy-build logs -l app=toy-csi-node -c toy-csi -f
ssh zain@10.10.10.131 'sudo journalctl -u kubelet -f | grep --line-buffered -E "UnmountDevice|durationBeforeRetry"'
kubectl get volumeattachment -o yaml | grep -A5 'status:'
kubectl get node pair-worker -o jsonpath='{.status.volumesInUse}{"\n"}'
```

:white_check_mark: **Expect:**

- Your driver logs a `NodeUnstageVolume` call, then another, with the gaps growing.
- The kubelet logs `UnmountDevice failed`, each time ending `No retries permitted until <time> (durationBeforeRetry <d>)`, with your `codes.Internal` message as the error.
- The `VolumeAttachment` still says `attached: true`, and the volume is still in `volumesInUse`, though no pod uses it.

### 4. Time the retries

Read the `durationBeforeRetry` values in order. Compare them with [module 8.4's reading answer](../../phases/08-storage.md#m8-4).

:white_check_mark: **Expect:** `500ms`, `1s`, `2s`, `4s` and so on, doubling until they stop at `2m2s`. From then on the kubelet retries about every two minutes, for ever.

**Why:** the loop lives in the **kubelet's volume manager**, not in the controller manager. Its backoff is hard-coded: 500ms initial and 2m2s maximum, in `pkg/util/goroutinemap/exponentialbackoff`. No flag changes it. `--attach-detach-reconcile-sync-period` (default `1m`), from your reading, belongs to the attach/detach controller. It only re-checks that attached volumes are still attached, so it isn't the loop you are watching.

### 5. Ask the controller manager

```sh
kubectl -n kube-system logs -l component=kube-controller-manager --tail=500 | grep -i detach
```

:white_check_mark: **Expect:** nothing about this volume. The attach/detach controller wants to detach, sees the volume in `volumesInUse`, and skips it. That "still mounted" message is logged only at verbosity 5.

**Why it never times out:** the controller force-detaches after 6 minutes (`maxWaitForUnmountDuration`) **only if the node is not `Ready`**. This node is healthy, so the `VolumeAttachment` stays until the kubelet reports the volume unmounted. Nothing times out into a clean state on its own.

### 6. Delete the driver's node pod

```sh
kubectl -n academy-build delete pod -l app=toy-csi-node
kubectl -n academy-build get pods -l app=toy-csi-node -o wide
```

:white_check_mark: **Expect:** the DaemonSet recreates the pod with the flag still set, and the retries carry on as before.

**Why:** your driver holds no state about the retry. The kubelet's actual state of the world still says "device mounted", and it keeps calling whatever answers on the socket.

### 7. Turn the flag off and watch it drain

```sh
kubectl -n academy-build patch ds toy-csi-node --type=json \
  -p '[{"op":"remove","path":"/spec/template/spec/containers/0/args/<index of --fail-unstage>"}]'
kubectl -n academy-build rollout status ds toy-csi-node
kubectl get volumeattachment -w
```

:white_check_mark: **Expect:** at the next retry, up to 2m2s later, the kubelet logs `UnmountDevice succeeded`. The `globalmount` directory goes, the volume leaves `volumesInUse`, and the `VolumeAttachment` is deleted.

## Takeaway

> A failed unstage is retried by the kubelet, backing off to every 2m2s for ever. The controller won't detach a volume a healthy node still reports in use, so nothing clears it except a successful unstage.

## Write down

- [ ] The retry intervals you measured, where the backoff is defined, and the fact that no flag governs it.
- [ ] What the `VolumeAttachment` and `volumesInUse` looked like while stuck.
- [ ] What an operator can do about a stuck detach that does not involve editing objects.

## Clean up

```sh
kubectl delete ns c3
kubectl -n academy-build get ds toy-csi-node -o jsonpath='{.spec.template.spec.containers[0].args}{"\n"}'
```

The second command must not show `--fail-unstage`. The driver stays deployed. Leave the cluster up for [8.C5](17-chaos-disk-fill.md).
