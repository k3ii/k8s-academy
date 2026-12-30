<a id="four-ways-a-pvc-stays-pending"></a>
# Induce all four causes of a Pending PVC, then diagnose each in 90 seconds

!!! abstract "At a glance"
    **You will learn:** to name the cause of a `Pending` PVC, and its fix, from `kubectl describe` alone, in under 90 seconds each, timed.

    **You will build:** four failure states, saved as manifests under `~/p8/` on `pair-cp` so [the CKA drill block](20-cka-drill-block.md) can rebuild them. This is the drill behind [the checklist item](../../phases/08-storage.md#checklist), and the most useful diagnostic reflex in the phase.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [the zone mismatch](05-zone-mismatch-by-construction.md): no PVs, no claims, no zone labels, and `lp-now`, `lp-wait` and `local-path-provisioner` still up.

    **Keep it running:** `pair` and the files in `~/p8/`. [Lab 7](07-volume-to-mount-trace.md) continues on the same cluster.

## Why this matters

`Pending` is one word for at least four different faults, and only some of them are about storage. Each leaves a different event on the PVC. Read the event and you know the cause; skip it and you can spend hours on the wrong layer.

## Steps

All commands run on `pair-cp`. The claims have neutral names so you can't read the cause off the name later.

### 1. Write the four cases to files

```sh
mkdir -p ~/p8 && cd ~/p8

# 1. No matching PV: a static claim nothing satisfies.
cat > pending-1-no-pv.yaml <<'EOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: amber}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: ""
  resources: {requests: {storage: 5Gi}}
EOF

# 2a. No provisioner: the class does not exist.
cat > pending-2a-no-class.yaml <<'EOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: birch}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: does-not-exist
  resources: {requests: {storage: 1Gi}}
EOF

# 2b. No provisioner: the class exists, but nothing serves its provisioner.
cat > pending-2b-no-provisioner.yaml <<'EOF'
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata: {name: no-driver}
provisioner: example.com/nope
volumeBindingMode: Immediate
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: cedar}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: no-driver
  resources: {requests: {storage: 1Gi}}
EOF

# 3. WaitForFirstConsumer with a pod that can't be scheduled.
cat > pending-3-unschedulable-pod.yaml <<'EOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: delta}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: lp-wait
  resources: {requests: {storage: 1Gi}}
---
apiVersion: v1
kind: Pod
metadata: {name: delta-app}
spec:
  nodeSelector: {disktype: nvme}
  containers:
  - name: app
    image: busybox:1.37
    command: [sh, -c, 'sleep infinity']
    volumeMounts: [{name: data, mountPath: /data}]
  volumes:
  - name: data
    persistentVolumeClaim: {claimName: delta}
EOF

# 4. The provisioner accepts the claim and fails to fulfil it.
cat > pending-4-provisioner-fails.yaml <<'EOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: ember}
spec:
  accessModes: [ReadWriteMany]
  storageClassName: lp-now
  resources: {requests: {storage: 1Gi}}
EOF
ls ~/p8
```

:white_check_mark: **Expect:** five files: `pending-1-no-pv.yaml`, `pending-2a-no-class.yaml`, `pending-2b-no-provisioner.yaml`, `pending-3-unschedulable-pod.yaml`, `pending-4-provisioner-fails.yaml`.

### 2. Predict each event, then build the cases

Write in your journal the event reason you expect on each claim. Then:

```sh
kubectl apply -f ~/p8/
sleep 20
kubectl get pvc
kubectl get storageclass
```

:white_check_mark: **Expect:** `amber`, `birch`, `cedar`, `delta` and `ember` all `Pending`. `delta-app` is `Pending` too.

### 3. Read each case's event

```sh
for p in amber birch cedar delta ember; do
  echo "== $p"
  kubectl get events --field-selector involvedObject.name=$p --sort-by=.lastTimestamp | tail -2
done
kubectl describe pod delta-app | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:**

| Claim | Event on the PVC | Cause | Fix |
|---|---|---|---|
| `amber` | `FailedBinding`: `no persistent volumes available for this claim and no storage class is set` | no static PV fits, and `""` forbids provisioning | create a fitting PV, or use a class |
| `birch` | `ProvisioningFailed`: `storageclass.storage.k8s.io "does-not-exist" not found` | the named class doesn't exist | fix the name, or create the class |
| `cedar` | `ExternalProvisioning`: `Waiting for a volume to be created either by the external provisioner 'example.com/nope' or manually by the system administrator…` | the class exists but no provisioner serves it; the event repeats and nothing else happens | install the provisioner, or fix `provisioner:` |
| `delta` | `WaitForPodScheduled`: `waiting for pod delta-app to be scheduled` | the pod can't be scheduled, so no node is chosen; the pod has `FailedScheduling` | fix the pod (here, its `nodeSelector`) |
| `ember` | `ProvisioningFailed`: `NodePath only supports ReadWriteOnce and ReadWriteOncePod (1.22+) access modes`, retried | the provisioner took the claim and refused it | ask for what it can provide |

**Why `birch` and `cedar` differ:** the PV controller looks up the class itself. A missing class is its own error, reported by the controller. A class that exists but names an external provisioner is handed off, and the controller can only say it is waiting; it can't know nobody is listening.

**Why `delta` costs people hours:** every symptom points at storage, and the fault is in the pod. The tell is `WaitForPodScheduled` naming a pod, **plus** that pod `Pending` with `FailedScheduling`. With no pod at all, the event is `WaitForFirstConsumer` instead, and that is normal.

:warning: **About case 4:** `local-path` has no capacity limit, so it can't show a provisioner running out of space. A CSI driver that checks capacity fails the same way, `ProvisioningFailed` with the driver's error, retried. After [lab 7](07-volume-to-mount-trace.md) installs one, try a 2Ti claim against `csi-hostpath-sc`: the event carries `OutOfRange` and `Requested capacity … exceeds maximum allowed …`.

### 4. Diagnose them cold, against a clock

Delete everything, rebuild in a random order, and have someone else pick the claim, or let `shuf` pick:

```sh
kubectl delete -f ~/p8/
for f in $(ls ~/p8/*.yaml | shuf); do kubectl apply -f $f; done
sleep 20
for p in $(shuf -e amber birch cedar delta ember); do
  read -p "next: $p — press Enter to start the clock" _
  start=$(date +%s)
  kubectl describe pvc $p
  read -p "say the cause and the fix, then press Enter" _
  echo "$p: $(( $(date +%s) - start ))s"
done
```

:white_check_mark: **Expect:** five diagnoses, each under 90 seconds, from `describe` output alone. Note any over 90 seconds and drill it again.

## Takeaway

> A `Pending` PVC always says why, in its last event. Read the reason before you read anything else, and remember the one where the reason is a pod.

## Write down

- [ ] A four-row table: symptom in `describe` → cause → fix. Keep it; it is exam material and incident material both.
- [ ] Your five times.
- [ ] The `~/p8/` filenames; [the CKA drill block](20-cka-drill-block.md) reuses them.

## Clean up

Delete the claims, the pod and the `no-driver` class. Keep the files in `~/p8/`. Leave the cluster up for [the mount trace](07-volume-to-mount-trace.md).

```sh
kubectl delete -f ~/p8/
kubectl get pvc,pv
```

:white_check_mark: **Expect:** no claims and no PVs. `lp-now`, `lp-wait` and `local-path-provisioner` remain.
