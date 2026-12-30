<a id="released-not-available"></a>
# A released PV does not return to the pool

!!! abstract "At a glance"
    **You will learn:** that deleting a bound PVC moves its PV to `Released`, not `Available`, and no controller moves it back on its own. The reclaim policy decides who does.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), still up from [the bind predictions](01-predict-the-bind.md), with its six PVs and their claims.

    **Keep it running:** `pair` and the PVs. [Lab 3](03-rewrite-a-claimref.md) uses them.

## Why this matters

`Retain`, `Delete` and `Recycle` are the only thing between a careless `kubectl delete namespace` and lost data. `Retain` makes a human look at the data first. `Delete` lets a provisioner destroy the backing volume. `Recycle` is deprecated scaffolding. Knowing which controller acts on each, and what the PV object looks like afterwards, is how you recover a volume instead of re-creating it.

## Steps

All commands run on `pair-cp`. Keep a PV watch open in a second terminal:

```sh
kubectl get pv -o custom-columns=NAME:.metadata.name,STATUS:.status.phase,POLICY:.spec.persistentVolumeReclaimPolicy,CLAIM:.spec.claimRef.name --watch
```

### 1. Say what `Released` means before you see it

Write in your journal what `Released` means that `Available` does not, in terms of the `claimRef` that sits on the PV object.

:white_check_mark: **Expect:** one sentence, written before step 2.

### 2. Delete a bound claim

```sh
kubectl delete pvc c5
kubectl get pv pv-5-rwo -o yaml | grep -A7 claimRef
```

:white_check_mark: **Expect:** `pv-5-rwo` goes `Bound` → `Released`. Its `claimRef` still names `c5`, with a UID, though `c5` no longer exists.

**Why:** with `Retain`, the controller only records that the claim is gone. A `Released` PV never matches a new claim, because the matcher takes only `Available` PVs. The stale `claimRef` is what keeps it out.

### 3. Return it to the pool

The controller respects the `claimRef`, so remove it. Don't delete and re-create the PV.

```sh
kubectl patch pv pv-5-rwo --type json -p '[{"op":"remove","path":"/spec/claimRef"}]'
kubectl get pv pv-5-rwo
```

:white_check_mark: **Expect:** `pv-5-rwo` goes `Available`. The data under `/mnt/pv-5-rwo`, if any, is untouched.

**Why:** a PV with no `claimRef` is `Available` by definition. With `Retain`, clearing it is the deliberate human step that says "I have looked at the data".

### 4. Repeat with `Delete`

Create a PV with `Delete` and bind a claim to it by name:

```sh
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: PersistentVolume
metadata: {name: pv-del}
spec:
  capacity: {storage: 1Gi}
  accessModes: [ReadWriteOnce]
  storageClassName: ""
  hostPath: {path: /mnt/pv-del}
  persistentVolumeReclaimPolicy: Delete
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: c-del}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: ""
  volumeName: pv-del
  resources: {requests: {storage: 1Gi}}
EOF
kubectl get pvc c-del
kubectl delete pvc c-del
kubectl describe pv pv-del | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** `c-del` binds. After its deletion, `pv-del` goes `Released`, then `Failed`. A `VolumeFailedDelete` event says `host_path deleter only supports /tmp/.+ but received provided /mnt/pv-del`. The PV object stays.

**Why:** with `Delete`, the controller asks the volume's plugin to destroy the backing storage, and deletes the PV only if that works. The in-tree `hostPath` deleter is a test toy that refuses anything outside `/tmp`. With a real provisioner, such as the one in [lab 4](04-delayed-binding-observed.md), `Delete` removes both the PV and the backing volume. That is the setting that loses data when a namespace is deleted carelessly.

Remove the failed PV by hand:

```sh
kubectl delete pv pv-del
```

### 5. Repeat with `Recycle`

Put a file where the PV points, on the worker, so you can see the scrub:

```sh
ssh zain@10.10.10.131 'sudo mkdir -p /mnt/pv-rec && echo old | sudo tee /mnt/pv-rec/data'
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: PersistentVolume
metadata: {name: pv-rec}
spec:
  capacity: {storage: 1Gi}
  accessModes: [ReadWriteOnce]
  storageClassName: ""
  hostPath: {path: /mnt/pv-rec}
  persistentVolumeReclaimPolicy: Recycle
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: c-rec}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: ""
  volumeName: pv-rec
  resources: {requests: {storage: 1Gi}}
EOF
kubectl delete pvc c-rec
kubectl describe pv pv-rec | sed -n '/Events/,$p'
ssh zain@10.10.10.131 'ls -A /mnt/pv-rec'
```

:white_check_mark: **Expect:** `apply` prints a warning: `The Recycle reclaim policy is deprecated. Instead, the recommended approach is to use dynamic provisioning.` After the delete, the events show `RecyclerPod` lines and `VolumeRecycled`. `pv-rec` returns to `Available`, and `/mnt/pv-rec` is empty.

**Why:** the controller runs a short-lived recycler pod that mounts the path and deletes everything in it. The API still accepts the policy but warns. For `hostPath` it only makes sense on a single node: the recycler pod scrubs the path on whichever node it lands on, which here is the worker only because the control plane is tainted.

:warning: **If the PV goes `Failed` with `VolumeFailedRecycle`,** read the event. The recycler pod needs its image pulled on the worker; a pull failure lands here.

Remove the demo PV:

```sh
kubectl delete pv pv-rec
```

:white_check_mark: **Expect:** the six PVs from lab 1 remain, and no `pv-del` or `pv-rec`.

## Takeaway

> `Released` means "the claim is gone but the PV still remembers it". Only a human clearing `claimRef`, or a plugin that can delete or scrub, ends that state.

## Write down

- [ ] The three reclaim policies, which controller acts on each, and what the PV looks like afterwards.
- [ ] Which of the three this cluster actually performed for `hostPath`, and which is deprecated.
- [ ] One sentence on why `Retain` is the safe default for a PV you created by hand.

## Clean up

Nothing more. Leave `pair` and lab 1's PVs and claims up. [Lab 3](03-rewrite-a-claimref.md) uses the same PVs.
