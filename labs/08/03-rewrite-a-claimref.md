<a id="rewrite-a-claimref"></a>
# Binding is reconciled state, not a transaction

!!! abstract "At a glance"
    **You will learn:** that a bind is two mutable fields on two objects, `pv.spec.claimRef` and `pvc.spec.volumeName`, which a controller keeps in agreement. Edit one side and the controller's response tells you which side it trusts.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [the released PV](02-released-not-available.md), with lab 1's PVs and claims. Read `syncClaim`, `syncVolume` and `bind` in `pv_controller.go` ([Module 8.2](../../phases/08-storage.md#m8-2)).

    **Keep it running:** `pair`. This lab's Clean up deletes every PV and claim. [Lab 4](04-delayed-binding-observed.md) wants a clean namespace on the same cluster.

## Why this matters

There is no moment where a bind is atomic. The controller writes the PV, then the PVC, and repairs whatever is half-done on its next pass. When an operator "fixes" a stuck bind by hand-editing one field, the controller decides the outcome, sometimes by marking a claim `Lost`. You want to know its rules before that happens on a volume with data on it.

## Steps

All commands run on `pair-cp`. Keep these open in other terminals:

```sh
kubectl get pv -o wide --watch
kubectl get pvc -o wide --watch
kubectl get events --watch
```

### 1. Confirm a bind has both halves

```sh
kubectl get pvc c2 -o jsonpath='{.spec.volumeName}{"\n"}'
kubectl get pv pv-10-rwo -o jsonpath='{.spec.claimRef.name} {.spec.claimRef.uid}{"\n"}'
```

:white_check_mark: **Expect:** `c2` names `pv-10-rwo`, and `pv-10-rwo`'s `claimRef` names `c2` with `c2`'s UID.

### 2. Create a claim that stays Pending

```sh
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: c7}
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: ""
  selector: {matchLabels: {tier: none}}
  resources: {requests: {storage: 1Gi}}
EOF
kubectl get pvc c7
```

:white_check_mark: **Expect:** `c7` is `Pending`. No PV carries `tier: none`.

### 3. Point the PV's `claimRef` at the Pending claim

Predict first, in your journal: what happens to `c2`, and to `c7`? Then replace `pv-10-rwo`'s `claimRef` with one naming `c7`, without a UID:

```sh
kubectl patch pv pv-10-rwo --type json -p '[{"op":"replace","path":"/spec/claimRef","value":{"kind":"PersistentVolumeClaim","namespace":"default","name":"c7"}}]'
kubectl get pv pv-10-rwo
kubectl get pvc c2 c7
kubectl describe pvc c2 | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** `c7` becomes `Bound` to `pv-10-rwo`, though its selector matches no PV. `c2` goes `Lost`, with a `ClaimMisbound` warning: `Two claims are bound to the same volume, this one is bound incorrectly`. `c2` still says `volumeName: pv-10-rwo`.

**Why:** a `claimRef` with no UID is a pre-bind. `syncVolume` leaves the PV `Available`, and when `syncClaim` runs for `c7`, the matcher returns a PV pre-bound to the claim before it tests the selector. `syncBoundClaim` then sees that `c2`'s PV names a different UID. It does not roll anything back. The PV's `claimRef` wins, and the losing claim is marked `Lost`, which is final.

### 4. Try the mirror: clear a claim's `volumeName`

```sh
kubectl patch pvc c1 --type json -p '[{"op":"remove","path":"/spec/volumeName"}]'
```

:white_check_mark: **Expect:** the API server refuses: `spec is immutable after creation except resources.requests and volumeAttributesClassName for bound claims`.

**Why:** validation lets `volumeName` change once, from empty to a name. After that, the PVC side of a bind can't be edited at all. Only the PV side can.

### 5. Clear the PV's `claimRef` instead

```sh
kubectl patch pv pv-10-slow --type json -p '[{"op":"remove","path":"/spec/claimRef"}]'
kubectl get pv pv-10-slow --watch
```

:white_check_mark: **Expect:** `pv-10-slow` flips to `Available`, then back to `Bound` to `c1` within about 15 seconds, with a fresh `claimRef` naming `c1`.

**Why:** `syncBoundClaim` finds `c1` still naming `pv-10-slow`, sees the PV is unbound, and binds it again. The claim's `volumeName` is the record it repairs from. The controller re-runs every claim on its resync period, which defaults to 15 seconds.

### 6. Make two claims name the same PV

```sh
for n in d1 d2; do
cat <<EOF | kubectl apply -f -
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: $n}
spec:
  accessModes: [ReadWriteMany]
  storageClassName: ""
  volumeName: pv-10-rwx
  resources: {requests: {storage: 1Gi}}
EOF
sleep 2
done
kubectl get pvc d1 d2
kubectl describe pvc d2 | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** `d1` is `Bound` to `pv-10-rwx`. `d2` stays `Pending`, with a `FailedBinding` warning: `volume "pv-10-rwx" already bound to a different claim.`

**Why:** the first claim the controller processes completes the bind. After that, the PV's `claimRef` holds `d1`'s UID, and `d2` is told so on every retry. `d2` is not `Lost`: it was never bound.

### 7. Look for the controller's decisions

```sh
kubectl get events --sort-by=.lastTimestamp | tail -30
kubectl -n kube-system logs -l component=kube-controller-manager --tail=300 | grep -i 'claim\|volume'
```

:white_check_mark: **Expect:** the events hold `ClaimMisbound` and `FailedBinding`. The controller-manager log is mostly silent: the PV controller logs these decisions at verbosity 4, above kubeadm's default. Nothing errored, and nothing was rolled back.

## Takeaway

> A bind is reconciled, not committed. The PV's `claimRef` is the authority; the claim's `volumeName` is a request that the controller honours, repairs from, or marks `Lost`.

## Write down

- [ ] Which field the controller treated as authoritative in step 3, cited to the function in `pv_controller.go` that decided (`syncBoundClaim`).
- [ ] Why step 4 failed and step 5 healed itself.
- [ ] Which of `d1` and `d2` kept the PV, and why the other is `Pending` rather than `Lost`.

## Clean up

Delete every claim, every PV and the `manual` StorageClass. [Lab 4](04-delayed-binding-observed.md) wants a clean namespace on the same cluster, with no default class.

```sh
kubectl delete pvc --all && kubectl delete pv --all
kubectl delete storageclass manual
```

:white_check_mark: **Expect:** `kubectl get pv,pvc,storageclass` shows no resources.
