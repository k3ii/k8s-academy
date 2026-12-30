<a id="predict-the-bind"></a>
# Predict which PV a PVC will bind to

!!! abstract "At a glance"
    **You will learn:** to name the PV a PVC will bind to *before* you apply it, by walking `findBestMatchForClaim` in your head. The target is five right out of five, plus one claim you predict cannot bind.

    **Before you start:** answer [Module 8.2's reading question](../../phases/08-storage.md#m8-2) from `index.go`: the order `findBestMatchForClaim` walks candidates in, and the tie-break when two PVs both fit. This lab is worthless as trial and error. Phase 7's `pair` must be [torn down](../../strands/lab-topologies.md#teardown); this lab builds a fresh [`pair`](../../strands/lab-topologies.md#pair).

    **Keep it running:** `pair` and the six PVs. [Lab 2](02-released-not-available.md) uses them.

## Why this matters

A static PV is matched, not chosen. The controller filters by access mode, size, class, selector and phase, then takes the smallest fit. If you can run that filter in your head, a PVC that binds to the "wrong" PV stops being a mystery. The bind also wastes capacity in ways nobody notices until the disk bill arrives.

## Setup

### 1. Make sure Phase 7's `pair` is gone

```sh
ssh hopper 'cd factory && just tofu labs destroy'
```

:white_check_mark: **Expect:** OpenTofu destroys the old `pair`, or reports nothing to destroy if Phase 7's Clean up already did it.

### 2. Bring up `pair`

The [standard way](../../strands/lab-topologies.md#provision):

```sh
ssh hopper
cd factory && git pull
just tofu labs apply -var 'topology=pair'
just gate 130 && just gate 131
just play
```

:white_check_mark: **Expect:** both gates pass and `just play` finishes without failed tasks.

### 3. Install Kubernetes and join the nodes

Run [the node baseline procedure](../../strands/lab-topologies.md#node-baseline-steps) on both nodes. Then build the cluster as in [`labs/01/01`](../01/01-provision-and-kubeadm-init.md). On `pair-cp`:

```sh
sudo kubeadm config images pull
sudo kubeadm init --pod-network-cidr=10.244.0.0/16 --apiserver-advertise-address=10.10.10.130
mkdir -p $HOME/.kube
sudo cp -i /etc/kubernetes/admin.conf $HOME/.kube/config
sudo chown $(id -u):$(id -g) $HOME/.kube/config
kubectl apply -f https://github.com/flannel-io/flannel/releases/latest/download/kube-flannel.yml
```

Run the printed `kubeadm join` line on `pair-worker` under `sudo`. Back on `pair-cp`:

```sh
kubectl get nodes
kubectl get storageclass
```

:white_check_mark: **Expect:** both nodes `Ready`. `get storageclass` says `No resources found`: a kubeadm cluster has no StorageClass and no provisioner.

## Steps

All commands run on `pair-cp`.

### 1. Create the six PVs and one StorageClass

The six PVs differ along exactly the axes the matcher tests: size (5Gi, 10Gi), access mode (RWO, RWX), class (`""` or `manual`) and a label. All are `hostPath` with `Retain`. The `manual` class is marked default, so that leaving the class out and writing `""` mean different things.

```sh
cat <<'EOF' | kubectl apply -f -
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: manual
  annotations: {storageclass.kubernetes.io/is-default-class: "true"}
provisioner: kubernetes.io/no-provisioner
volumeBindingMode: Immediate
---
apiVersion: v1
kind: PersistentVolume
metadata: {name: pv-5-rwo}
spec:
  capacity: {storage: 5Gi}
  accessModes: [ReadWriteOnce]
  storageClassName: ""
  hostPath: {path: /mnt/pv-5-rwo}
  persistentVolumeReclaimPolicy: Retain
---
apiVersion: v1
kind: PersistentVolume
metadata: {name: pv-5-rwx}
spec:
  capacity: {storage: 5Gi}
  accessModes: [ReadWriteMany]
  storageClassName: ""
  hostPath: {path: /mnt/pv-5-rwx}
  persistentVolumeReclaimPolicy: Retain
---
apiVersion: v1
kind: PersistentVolume
metadata: {name: pv-5-manual}
spec:
  capacity: {storage: 5Gi}
  accessModes: [ReadWriteOnce]
  storageClassName: manual
  hostPath: {path: /mnt/pv-5-manual}
  persistentVolumeReclaimPolicy: Retain
---
apiVersion: v1
kind: PersistentVolume
metadata: {name: pv-10-rwo}
spec:
  capacity: {storage: 10Gi}
  accessModes: [ReadWriteOnce]
  storageClassName: ""
  hostPath: {path: /mnt/pv-10-rwo}
  persistentVolumeReclaimPolicy: Retain
---
apiVersion: v1
kind: PersistentVolume
metadata: {name: pv-10-rwx}
spec:
  capacity: {storage: 10Gi}
  accessModes: [ReadWriteMany]
  storageClassName: ""
  hostPath: {path: /mnt/pv-10-rwx}
  persistentVolumeReclaimPolicy: Retain
---
apiVersion: v1
kind: PersistentVolume
metadata:
  name: pv-10-slow
  labels: {tier: slow}
spec:
  capacity: {storage: 10Gi}
  accessModes: [ReadWriteOnce]
  storageClassName: ""
  hostPath: {path: /mnt/pv-10-slow}
  persistentVolumeReclaimPolicy: Retain
EOF
kubectl get pv
```

:white_check_mark: **Expect:** six PVs, all `Available`, and a StorageClass `manual (default)`.

### 2. Open two watches

`kubectl get --watch` takes one resource type, so `get pv,pvc --watch` fails. Use two terminals on `pair-cp`:

```sh
kubectl get pv -o wide --watch    # terminal 1
kubectl get pvc -o wide --watch   # terminal 2
```

:white_check_mark: **Expect:** both watches print their current lists and wait.

### 3. Write the six predictions before you apply anything

These are the claims, applied in this order in step 4. For each one, write in your journal the PV you expect and the rule that picks it.

| Claim | Request | Class | Extra |
|---|---|---|---|
| `c1` | 1Gi RWO | `""` | `selector: {matchLabels: {tier: slow}}` |
| `c2` | 7Gi RWO | `""` | |
| `c3` | 3Gi RWX | `""` | |
| `c4` | 1Gi RWO | field left out | |
| `c5` | 1Gi RWO | `""` | |
| `c6` | 20Gi RWO | `""` | the one you predict cannot bind |

For `c2`, also write how much capacity the bind wastes. For `c6`, write the reason it stays `Pending`.

:white_check_mark: **Expect:** six written predictions, each with a reason, made before any claim exists.

### 4. Apply the claims one at a time and compare

Apply each claim, look at the watches, and mark your prediction right or wrong before you apply the next one.

```sh
pvc() {  # name size mode class-line [extra-line]
cat <<EOF | kubectl apply -f -
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: $1}
spec:
  accessModes: [$3]
  resources: {requests: {storage: $2}}
  $4
  $5
EOF
}
pvc c1 1Gi  ReadWriteOnce 'storageClassName: ""' 'selector: {matchLabels: {tier: slow}}'
pvc c2 7Gi  ReadWriteOnce 'storageClassName: ""'
pvc c3 3Gi  ReadWriteMany 'storageClassName: ""'
pvc c4 1Gi  ReadWriteOnce ''
pvc c5 1Gi  ReadWriteOnce 'storageClassName: ""'
pvc c6 20Gi ReadWriteOnce 'storageClassName: ""'
kubectl get pvc
```

:white_check_mark: **Expect:**

| Claim | Binds to | Rule |
|---|---|---|
| `c1` | `pv-10-slow` | the selector filters first; size can't beat it |
| `c2` | `pv-10-rwo` | smallest RWO PV with class `""` that holds 7Gi; 3Gi wasted |
| `c3` | `pv-5-rwx` | smallest PV that offers RWX |
| `c4` | `pv-5-manual` | admission filled in the default class `manual`; only one PV has it |
| `c5` | `pv-5-rwo` | smallest RWO PV with class `""` left |
| `c6` | nothing, `Pending` | no PV holds 20Gi, and class `""` means no provisioner may help |

`pv-10-rwx` stays `Available`.

**Why:** the matcher groups candidate PVs by access-mode set and tries the groups with the fewest modes first. An RWO claim never matches an RWX-only PV, because the PV must offer every mode the claim asks for. Inside a group it skips PVs that are too small, in the wrong class, or fail the selector, and keeps the smallest that fits. There is no partial fulfilment: 7Gi on a 10Gi PV costs 10Gi.

:warning: **If you applied `c2` before `c1`,** `c2` might have taken `pv-10-slow`. Two equal-size PVs tie, and the tie goes to whichever the index returns first, which is not a fixed order. That is a good wrong prediction to write down.

### 5. Read why `c6` is Pending

```sh
kubectl describe pvc c6 | sed -n '/Events/,$p'
kubectl get pvc c4 -o jsonpath='{.spec.storageClassName}{"\n"}'
```

:white_check_mark: **Expect:** a `FailedBinding` event: `no persistent volumes available for this claim and no storage class is set`. `c4` reports class `manual`, which nobody wrote.

### 6. Look at both halves of one bind

```sh
kubectl get pv pv-10-rwo -o jsonpath='{.spec.claimRef}' | jq
kubectl get pvc c2 -o jsonpath='{.spec.volumeName}{"\n"}'
kubectl get pv pv-10-rwo -o jsonpath='{.metadata.annotations}{"\n"}'
kubectl get pvc c2 -o jsonpath='{.metadata.annotations}{"\n"}'
```

:white_check_mark: **Expect:** the PV's `claimRef` names `default/c2` with its UID. The PVC's `volumeName` is `pv-10-rwo`. The PV carries `pv.kubernetes.io/bound-by-controller: "yes"`. The PVC carries both `pv.kubernetes.io/bind-completed: "yes"` and `pv.kubernetes.io/bound-by-controller: "yes"`.

**Why:** the controller's `bind()` writes the PV first and the PVC second, as two separate API calls. The bind is two-sided, and neither side alone is the truth. [Lab 3](03-rewrite-a-claimref.md) pulls on that.

### 7. Look for the controller's own account

```sh
kubectl get events --sort-by=.lastTimestamp | grep -i 'pvc\|claim\|volume'
kubectl -n kube-system logs -l component=kube-controller-manager --tail=200 | grep -i 'volume\|claim'
```

:white_check_mark: **Expect:** the events show `FailedBinding` for `c6`. The controller-manager log shows little or nothing about the binds.

**Why:** the PV controller logs its bind decisions at verbosity 2 and above, and kubeadm runs it at the default. The events and the two fields from step 6 are your evidence.

## Takeaway

> A PV is matched, not chosen: access mode, class, selector and size filter, then the smallest fit wins, and the PVC pays for all of it.

## Write down

- [ ] The six predictions with outcomes, and at least one you got wrong, with why.
- [ ] One paragraph on the 3Gi wasted in `c2` and what it means for sizing PVs or a StorageClass.
- [ ] The difference between `storageClassName: ""` and leaving the field out, in one sentence.

[The checklist requires the predictions](../../phases/08-storage.md#checklist).

## Clean up

Nothing. Leave `pair`, the six PVs, the claims and the `manual` StorageClass up. [Lab 2](02-released-not-available.md) needs the six PVs.
