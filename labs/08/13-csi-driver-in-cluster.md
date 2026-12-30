<a id="csi-driver-in-cluster"></a>
# Deploy the driver with its sidecars and provision a volume with it

!!! abstract "At a glance"
    **You will build:** a pod running on a PVC dynamically provisioned by **your** driver. The Controller service runs as a Deployment beside `csi-provisioner` and `csi-attacher`; the Node service runs as a DaemonSet beside `node-driver-registrar`. This is [stage 2](../../strands/build-mechanics.md#two-stages).

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair). Bring it back up if [stage 1](12-csi-driver-sanity.md) ran after a teardown; otherwise it is still there from [the finalizer deadlock](11-finalizer-deadlock.md). You need the stage 1 driver passing `csi-sanity`, and `forge`'s registry reachable from the nodes.

    **Keep it running:** the driver, in namespace `academy-build`: CSIDriver `toy.csi.academy`, Deployment `toy-csi-controller`, DaemonSet `toy-csi-node` (label `app=toy-csi-node`, driver container `toy-csi`), StorageClass `toy-csi`. [8.C3](16-chaos-detach-failure.md) and [the capstone](../../phases/08-storage.md#capstone) use it.

## Why this matters

Your binary never watches the API. The sidecars are Kubernetes controllers that turn Kubernetes objects into the RPCs you implemented in stage 1: `csi-provisioner` turns a PVC into `CreateVolume`, `csi-attacher` turns a `VolumeAttachment` into an attach, and `node-driver-registrar` tells the kubelet where your socket is. That separation is the architectural idea of the whole interface. This lab also makes you break `mountPropagation` on purpose, which is [lab 8](08-umount-under-a-running-pod.md)'s lesson from the other side.

## Steps

### 1. Ship a `scratch` image through `forge`'s registry

The image is a static binary in a [`scratch` image](../../strands/build-mechanics.md#base-image), pushed to [`forge`'s registry](../../strands/build-mechanics.md#registry) and pulled by the nodes.

```sh
cd ~/src/k8s-academy/build/08-csi-driver
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o toy-csi ./cmd/toy-csi
cat > Dockerfile <<'EOF'
FROM scratch
COPY toy-csi /toy-csi
ENTRYPOINT ["/toy-csi"]
EOF
docker buildx build --platform linux/amd64 -t forge.lab:5000/academy/toy-csi:v1 --push .
curl -s http://forge.lab:5000/v2/academy/toy-csi/tags/list
```

:white_check_mark: **Expect:** `{"name":"academy/toy-csi","tags":["v1"]}`.

:warning: **If your driver mounts with `k8s.io/mount-utils`,** it runs `/bin/mount`, which a `scratch` image doesn't have. Call `unix.Mount(source, target, "", unix.MS_BIND, "")` and `unix.Unmount` from `golang.org/x/sys/unix` instead.

### 2. Give each half its own identity

Each half gets [its own ServiceAccount](../../strands/build-mechanics.md#identity). The controller's sidecars need a hand-written ClusterRole. The node half needs **no** API access at all: the registrar talks to the kubelet over a socket, and your driver never calls the API. That is as different as two identities get.

The manifests in this lab go in `build/08-csi-driver/deploy/`, next to the code. Apply them wherever you run `kubectl` against `pair`.

```sh
mkdir -p deploy
cat > deploy/rbac.yaml <<'EOF'
apiVersion: v1
kind: Namespace
metadata: {name: academy-build}
---
apiVersion: v1
kind: ServiceAccount
metadata: {name: toy-csi-controller, namespace: academy-build}
---
apiVersion: v1
kind: ServiceAccount
metadata: {name: toy-csi-node, namespace: academy-build}
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata: {name: toy-csi-controller}
rules:
# csi-provisioner
- apiGroups: [""]
  resources: [persistentvolumes]
  verbs: [get, list, watch, create, patch, delete]
- apiGroups: [""]
  resources: [persistentvolumeclaims]
  verbs: [get, list, watch, update]
- apiGroups: [storage.k8s.io]
  resources: [storageclasses]
  verbs: [get, list, watch]
- apiGroups: [""]
  resources: [events]
  verbs: [list, watch, create, update, patch]
- apiGroups: [""]
  resources: [nodes]
  verbs: [get, list, watch]
- apiGroups: [snapshot.storage.k8s.io]
  resources: [volumesnapshots]
  verbs: [get, list, watch, update]
- apiGroups: [snapshot.storage.k8s.io]
  resources: [volumesnapshotcontents]
  verbs: [get, list]
# both sidecars
- apiGroups: [storage.k8s.io]
  resources: [csinodes]
  verbs: [get, list, watch]
- apiGroups: [storage.k8s.io]
  resources: [volumeattachments]
  verbs: [get, list, watch, patch]
# csi-attacher
- apiGroups: [storage.k8s.io]
  resources: [volumeattachments/status]
  verbs: [patch]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata: {name: toy-csi-controller}
subjects:
- {kind: ServiceAccount, name: toy-csi-controller, namespace: academy-build}
roleRef: {kind: ClusterRole, name: toy-csi-controller, apiGroup: rbac.authorization.k8s.io}
EOF
kubectl apply -f deploy/rbac.yaml
SA=system:serviceaccount:academy-build
kubectl auth can-i create persistentvolumes --as=$SA:toy-csi-controller
kubectl auth can-i list pods --as=$SA:toy-csi-controller
kubectl auth can-i get persistentvolumes --as=$SA:toy-csi-node
```

:white_check_mark: **Expect:** `yes`, then `no`, then `no`.

### 3. Deploy the CSIDriver object and the Controller service

`attachRequired: true` makes the kubelet wait for a `VolumeAttachment`. Your driver doesn't advertise `PUBLISH_UNPUBLISH_VOLUME`, so `csi-attacher` marks each attachment `attached` without calling it. The object still exists, and drills [8.C3](16-chaos-detach-failure.md) and 8.C4 read it.

Both halves keep volumes in the same host directory, `/var/lib/toy-csi`. That works only because `pair` has one schedulable node; mount it at whatever path your store uses. The memory requests are placeholders until step 8.

```sh
cat > deploy/controller.yaml <<'EOF'
apiVersion: storage.k8s.io/v1
kind: CSIDriver
metadata: {name: toy.csi.academy}
spec:
  attachRequired: true
  podInfoOnMount: false
  volumeLifecycleModes: [Persistent]
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: toy-csi-controller, namespace: academy-build}
spec:
  replicas: 1
  selector: {matchLabels: {app: toy-csi-controller}}
  template:
    metadata: {labels: {app: toy-csi-controller}}
    spec:
      serviceAccountName: toy-csi-controller
      containers:
      - name: toy-csi
        image: forge.lab:5000/academy/toy-csi:v1
        args: [--endpoint=unix:///csi/csi.sock, --node-id=$(NODE_NAME)]
        env: [{name: NODE_NAME, valueFrom: {fieldRef: {fieldPath: spec.nodeName}}}]
        resources: {requests: {memory: 32Mi}}
        volumeMounts:
        - {name: socket-dir, mountPath: /csi}
        - {name: store, mountPath: /var/lib/toy-csi}
      - name: csi-provisioner
        image: registry.k8s.io/sig-storage/csi-provisioner:v6.4.0
        args: [--csi-address=/csi/csi.sock, --v=2]
        resources: {requests: {memory: 32Mi}}
        volumeMounts: [{name: socket-dir, mountPath: /csi}]
      - name: csi-attacher
        image: registry.k8s.io/sig-storage/csi-attacher:v4.13.0
        args: [--csi-address=/csi/csi.sock, --v=2]
        resources: {requests: {memory: 32Mi}}
        volumeMounts: [{name: socket-dir, mountPath: /csi}]
      volumes:
      - {name: socket-dir, emptyDir: {}}
      - {name: store, hostPath: {path: /var/lib/toy-csi, type: DirectoryOrCreate}}
EOF
kubectl apply -f deploy/controller.yaml
kubectl -n academy-build rollout status deploy toy-csi-controller
kubectl get csidrivers -o wide
```

:white_check_mark: **Expect:** the controller pod `3/3 Running` on `pair-worker`, and `toy.csi.academy` listed with `ATTACHREQUIRED true`.

### 4. Deploy the Node service, without mount propagation

The node plugin needs `/var/lib/kubelet` from the host: the publish targets live under `pods/`, staging paths and its socket under `plugins/`. Deploy it **without** `mountPropagation` first. `toy-csi` stays the first container; [8.C3](16-chaos-detach-failure.md) patches it by index.

```sh
cat > deploy/node.yaml <<'EOF'
apiVersion: apps/v1
kind: DaemonSet
metadata: {name: toy-csi-node, namespace: academy-build}
spec:
  selector: {matchLabels: {app: toy-csi-node}}
  template:
    metadata: {labels: {app: toy-csi-node}}
    spec:
      serviceAccountName: toy-csi-node
      automountServiceAccountToken: false
      containers:
      - name: toy-csi
        image: forge.lab:5000/academy/toy-csi:v1
        args: [--endpoint=unix:///var/lib/kubelet/plugins/toy.csi.academy/csi.sock, --node-id=$(NODE_NAME)]
        env: [{name: NODE_NAME, valueFrom: {fieldRef: {fieldPath: spec.nodeName}}}]
        securityContext: {privileged: true}
        resources: {requests: {memory: 32Mi}}
        volumeMounts:
        - {name: kubelet-dir, mountPath: /var/lib/kubelet}   # step 7 adds Bidirectional here
        - {name: store, mountPath: /var/lib/toy-csi}
      - name: node-driver-registrar
        image: registry.k8s.io/sig-storage/csi-node-driver-registrar:v2.18.0
        args:
        - --csi-address=/csi/csi.sock
        - --kubelet-registration-path=/var/lib/kubelet/plugins/toy.csi.academy/csi.sock
        resources: {requests: {memory: 16Mi}}
        volumeMounts:
        - {name: plugin-dir, mountPath: /csi}
        - {name: registration-dir, mountPath: /registration}
      volumes:
      - {name: kubelet-dir, hostPath: {path: /var/lib/kubelet, type: Directory}}
      - {name: plugin-dir, hostPath: {path: /var/lib/kubelet/plugins/toy.csi.academy, type: DirectoryOrCreate}}
      - {name: registration-dir, hostPath: {path: /var/lib/kubelet/plugins_registry, type: Directory}}
      - {name: store, hostPath: {path: /var/lib/toy-csi, type: DirectoryOrCreate}}
EOF
kubectl apply -f deploy/node.yaml
kubectl -n academy-build rollout status ds toy-csi-node
kubectl get csinodes -o wide
kubectl get csinode pair-worker -o jsonpath='{.spec.drivers[*].name}{"\n"}'
```

:white_check_mark: **Expect:** one `toy-csi-node` pod, `2/2 Running`, on `pair-worker` only (the control plane's taint keeps it off `pair-cp`). The worker's `CSINode` now lists `toy.csi.academy`.

**Why:** the registrar put a socket in `/var/lib/kubelet/plugins_registry`. The kubelet found it, called `NodeGetInfo` on your driver, and wrote the `CSINode` entry.

### 5. Provision a volume and watch `CreateVolume` arrive

In two more terminals:

```sh
kubectl -n academy-build logs -l app=toy-csi-controller -c toy-csi -f
kubectl -n academy-build logs -l app=toy-csi-node -c toy-csi -f
```

Then create the class, a PVC and a pod:

```sh
cat > deploy/demo.yaml <<'EOF'
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata: {name: toy-csi}
provisioner: toy.csi.academy
reclaimPolicy: Delete
volumeBindingMode: Immediate
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: toy-pvc}
spec:
  storageClassName: toy-csi
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 100Mi}}
---
apiVersion: v1
kind: Pod
metadata: {name: toy-pod}
spec:
  containers:
  - name: app
    image: busybox:1.37
    command: [sh, -c, 'echo hello-from-toy > /data/hello; sleep 3600']
    volumeMounts: [{name: data, mountPath: /data}]
  volumes:
  - name: data
    persistentVolumeClaim: {claimName: toy-pvc}
EOF
kubectl apply -f deploy/demo.yaml
kubectl wait --for=condition=Ready pod/toy-pod
kubectl get pvc toy-pvc
kubectl get volumeattachment -o wide
```

:white_check_mark: **Expect:**

- The controller log shows `CreateVolume` as soon as the PVC exists. `toy-pvc` is `Bound`.
- A `VolumeAttachment` for `toy.csi.academy` on `pair-worker` with `ATTACHED true`.
- The node log shows `NodeStageVolume`, then `NodePublishVolume`. `toy-pod` is `Running`.

### 6. Find what broke without `mountPropagation`

The pod runs, but look where its data went:

```sh
UID_=$(kubectl get pod toy-pod -o jsonpath='{.metadata.uid}')
PV=$(kubectl get pvc toy-pvc -o jsonpath='{.spec.volumeName}')
ssh zain@10.10.10.131
sudo findmnt -R /var/lib/kubelet | grep $PV
sudo ls /var/lib/kubelet/pods/$UID_/volumes/kubernetes.io~csi/$PV/mount
sudo find /var/lib/toy-csi -name hello
pid=$(sudo crictl inspect $(sudo crictl ps -q --name toy-csi --pod $(sudo crictl pods -q --label app=toy-csi-node)) | jq .info.pid)
sudo nsenter -t $pid -m findmnt -R /var/lib/kubelet | grep $PV
```

(Set `UID_` and `PV` on the worker too, or paste the values.)

:white_check_mark: **Expect:**

- The host's `findmnt` shows **no** mount at the publish path.
- `hello` sits in the host's publish directory, on the node's root filesystem, and **not** in your store under `/var/lib/toy-csi`.
- Inside the node plugin's mount namespace, the bind mount is there.

**Why:** your driver made the mount inside its own container's mount namespace. Without propagation, the mount stayed there. The container runtime then bind-mounted the host's plain, empty directory into `toy-pod`, so the pod wrote to the wrong place and nothing failed. It is [lab 8](08-umount-under-a-running-pod.md)'s divergence again.

Now delete the pod and watch the node log:

```sh
kubectl delete pod toy-pod --wait=false
kubectl get pod toy-pod -w
```

:white_check_mark: **Expect:** `NodeUnpublishVolume` arrives. What happens next depends on your code: it unmounts the mount in its own namespace, and then finds the pod's file in the host directory. If it can't remove the directory, or the kubelet can't, the pod stays `Terminating` and the kubelet log says so. Write down what yours did.

### 7. Add `Bidirectional` and try again

`Bidirectional` is allowed only in a privileged container, which the node plugin already is.

```sh
kubectl delete -f deploy/demo.yaml --wait=false
kubectl delete pod toy-pod --force --grace-period=0 2>/dev/null
sed -i 's|- {name: kubelet-dir, mountPath: /var/lib/kubelet}.*|- {name: kubelet-dir, mountPath: /var/lib/kubelet, mountPropagation: Bidirectional}|' deploy/node.yaml
kubectl apply -f deploy/node.yaml
kubectl -n academy-build rollout status ds toy-csi-node
kubectl apply -f deploy/demo.yaml
kubectl wait --for=condition=Ready pod/toy-pod
ssh zain@10.10.10.131 'sudo findmnt -R /var/lib/kubelet | grep kubernetes.io~csi; sudo find /var/lib/toy-csi -name hello'
```

:white_check_mark: **Expect:** the host now shows the publish mount, sourced from `/var/lib/toy-csi/…`, and `hello` is inside your store.

:warning: **If step 6 left a pod stuck `Terminating`** or a stray directory under `/var/lib/kubelet/pods/`, clear it before this step: force-delete the pod, then remove the leftover `…/volumes/kubernetes.io~csi/<pv>` directory on the worker by hand.

### 8. Set memory requests from `kubectl top`

Each container gets [a memory request taken from `kubectl top pod`](../../strands/build-mechanics.md#sizing):

```sh
kubectl -n academy-build top pod --containers
```

Replace the placeholder requests in `deploy/controller.yaml` and `deploy/node.yaml` with what you measured plus some headroom, and apply both again.

:white_check_mark: **Expect:** a reading for every container, and requests in the manifests that match them. Both pods roll and come back `Running`.

### 9. Get into a container with no shell

```sh
kubectl -n academy-build exec ds/toy-csi-node -c toy-csi -- sh
kubectl -n academy-build debug -it $(kubectl -n academy-build get pod -l app=toy-csi-node -o name) --image=busybox:1.37 --target=toy-csi
```

:white_check_mark: **Expect:** the `exec` fails because there is no `sh`: `executable file not found in $PATH`. The `debug` command gives you a busybox shell where `ps` shows your `toy-csi` process.

**Why:** a `scratch` image has no shell. An ephemeral container that shares the target's process namespace is the way in.

## Takeaway

> The sidecars watch the API and your driver answers RPCs. The node plugin's mounts must propagate to the host, or the kubelet and the pod see different filesystems.

## Write down

- [ ] What broke in step 6 without `mountPropagation: Bidirectional`, and why, in terms of mount namespaces. [Checklist item](../../phases/08-storage.md#checklist); the best answer to it is the one you got the hard way.
- [ ] Which sidecar turned which object into which RPC.
- [ ] Why the node ServiceAccount needs no permissions.

## Clean up

Leave the driver deployed. [8.C3](16-chaos-detach-failure.md) needs it, and [the capstone](../../phases/08-storage.md#capstone) needs one of its two traces to run through your own `CreateVolume`.
