<a id="delayed-binding-observed"></a>
# Delayed binding, observed delaying something

!!! abstract "At a glance"
    **You will learn:** that a PVC against a `WaitForFirstConsumer` class stays `Pending`, with no error, until a pod that uses it is scheduled. The bind then happens *at scheduling time*, inside the scheduler. You will also see what a node-local provisioner does with an `Immediate` class: it can't serve one.

    **Before you start:** answer [Module 8.3's reading question](../../phases/08-storage.md#m8-3): what `volume_binding.go` does at each of its extension points. Steps 3 and 4 make that answer visible. [`pair`](../../strands/lab-topologies.md#pair), clean from [the claimRef rewrite](03-rewrite-a-claimref.md).

    **You will build:** `local-path-provisioner`, the phase's [ecosystem rock](../../phases/08-storage.md#ecosystem), and two StorageClasses over it, `lp-now` and `lp-wait`.

    **Keep it running:** `local-path-provisioner` and both StorageClasses. [Lab 5](05-zone-mismatch-by-construction.md) needs the classes, and later labs need the provisioner.

## Why this matters

With `Immediate` binding, storage is placed before anyone knows where the pod will run. With `WaitForFirstConsumer`, the scheduler picks a node first and storage follows. A `Pending` PVC under `WaitForFirstConsumer` is not broken; it is waiting by design. Telling that apart from a real failure is half of [lab 6](06-four-ways-a-pvc-stays-pending.md).

## Setup

### 1. Install `local-path-provisioner`

```sh
kubectl apply -f https://raw.githubusercontent.com/rancher/local-path-provisioner/v0.0.39/deploy/local-path-storage.yaml
kubectl -n local-path-storage get pods -o wide
kubectl get storageclass
```

:white_check_mark: **Expect:** one `local-path-provisioner` pod `Running` on `pair-worker`. A StorageClass `local-path` exists, provisioner `rancher.io/local-path`, `WaitForFirstConsumer`, and it is not marked default.

**Why on the worker:** the control plane is tainted. Volumes go under `/opt/local-path-provisioner` on whichever node is picked, created by a short-lived helper pod.

## Steps

All commands run on `pair-cp`.

### 1. Create two classes that differ in one field

```sh
for mode in Immediate WaitForFirstConsumer; do
  name=lp-now; [ $mode = WaitForFirstConsumer ] && name=lp-wait
cat <<EOF | kubectl apply -f -
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata: {name: $name}
provisioner: rancher.io/local-path
reclaimPolicy: Delete
volumeBindingMode: $mode
EOF
done
kubectl get storageclass
```

:white_check_mark: **Expect:** `lp-now` (`Immediate`) and `lp-wait` (`WaitForFirstConsumer`), both with provisioner `rancher.io/local-path`.

### 2. Predict, then create one PVC per class with no pod

Write in your journal what each PVC will do with no pod at all. Then:

```sh
for c in now wait; do
cat <<EOF | kubectl apply -f -
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: $c-pvc}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: lp-$c
  resources: {requests: {storage: 1Gi}}
EOF
done
sleep 10
kubectl get pvc -o jsonpath='{range .items[*]}{.metadata.name}{"\t"}{.status.phase}{"\t"}{.spec.volumeName}{"\n"}{end}'
kubectl describe pvc wait-pvc | sed -n '/Events/,$p'
kubectl describe pvc now-pvc | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** both are `Pending`, with no volume.

- `wait-pvc` has one `Normal` `WaitForFirstConsumer` event: `waiting for first consumer to be created before binding`. Nothing is broken; that is the design.
- `now-pvc` has a `Provisioning` event, then a `Warning` `ProvisioningFailed` ending in `configuration error, no node was specified`, retried with backoff.

**Why:** `Immediate` asks the provisioner to create a volume right now, with no node chosen. `local-path` makes a directory on one node, so it can't act without one, and refuses. A node-local provisioner only works with `WaitForFirstConsumer`.

### 3. Give each PVC a pod

```sh
for c in now wait; do
cat <<EOF | kubectl apply -f -
apiVersion: v1
kind: Pod
metadata: {name: $c-pod}
spec:
  containers:
  - name: app
    image: busybox:1.37
    command: [sh, -c, 'sleep infinity']
    volumeMounts: [{name: data, mountPath: /data}]
  volumes:
  - name: data
    persistentVolumeClaim: {claimName: $c-pvc}
EOF
done
kubectl get pods -o wide
kubectl describe pod now-pod | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** `wait-pod` is `Running` on `pair-worker`. `now-pod` stays `Pending`, with a `FailedScheduling` event containing `pod has unbound immediate PersistentVolumeClaims`.

**Why:** the `volumebinding` plugin's `PreFilter` rejects any pod whose `Immediate` claim isn't bound yet. Binding those is the PV controller's job, not the scheduler's.

### 4. Read the order in which the wait happened

```sh
kubectl get events --sort-by=.lastTimestamp | grep -E 'wait-pvc|wait-pod'
kubectl get pvc wait-pvc -o jsonpath='{.metadata.annotations}{"\n"}{.spec.volumeName}{"\n"}'
kubectl get pv -o custom-columns=NAME:.metadata.name,CLAIM:.spec.claimRef.name,NODE:.spec.nodeAffinity.required.nodeSelectorTerms[0].matchExpressions[0].values[0]
```

:white_check_mark: **Expect:** for `wait-pvc`, in order: `WaitForFirstConsumer`, `ExternalProvisioning`, `Provisioning`, `ProvisioningSucceeded`. Only then does `wait-pod` get `Scheduled`, `Successfully assigned default/wait-pod to pair-worker`. The PVC carries `volume.kubernetes.io/selected-node: pair-worker` and now has a `volumeName`. The new PV is pinned to `pair-worker` by node affinity.

**Why:** the scheduler chose the node, wrote it on the PVC as `selected-node` in `PreBind`, and waited for the provisioner to create and bind the PV. Only then did it bind the pod to the node. So `volumeName` appears just before the pod's `nodeName`, not after.

:warning: **If you look in the scheduler log for this,** it stays quiet. The plugin logs its `PreBind` work at verbosity 5, and kubeadm runs the scheduler at the default. The events and the annotation are the evidence.

### 5. Match what you saw to the extension points

In 1.35, `volumebinding` implements `PreFilter`, `Filter`, `PreScore`, `Score`, `Reserve` (with `Unreserve`) and `PreBind`. Write which one did each part of what you saw: rejecting `now-pod`, checking that `pair-worker` could hold a new volume, assuming the bind in the scheduler's cache, and writing `selected-node` then waiting.

:white_check_mark: **Expect:** four lines, checked against your reading answer: `PreFilter` rejected `now-pod`; `Filter` checked the node; `Reserve` assumed the bind; `PreBind` wrote `selected-node` and waited. `PreScore` and `Score` did nothing here: they only score when a pod has static PVs to choose between, or storage capacity scoring is on.

## Takeaway

> `WaitForFirstConsumer` is not a delay in storage. It moves the storage decision into the scheduler, where the node is known. A node-local provisioner has no other way to work.

## Write down

- [ ] Which extension point did which part, in your own words.
- [ ] The two `Pending` PVCs from step 2, and the one event that tells them apart.
- [ ] Why `volumeName` appeared before the pod's `nodeName`.

## Clean up

Delete the pods and claims. Leave `local-path-provisioner` and both StorageClasses up: [lab 5](05-zone-mismatch-by-construction.md) needs both classes.

```sh
kubectl delete pod now-pod wait-pod
kubectl delete pvc now-pvc wait-pvc
kubectl get pv
```

:white_check_mark: **Expect:** the provisioned PV is deleted with its claim (reclaim policy `Delete`), and `get pv` shows no resources.
