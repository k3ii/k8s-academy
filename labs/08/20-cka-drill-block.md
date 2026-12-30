<a id="cka-drill-block"></a>
# The CKA drill block, as a timed harness

!!! abstract "At a glance"
    **You will learn:** to do the phase's three exam tasks inside their clocks. You run this timed session until every task passes twice in a row, on a cluster you didn't prepare by hand.

    **Before you start:** a **freshly provisioned** [`pair`](../../strands/lab-topologies.md#pair), **not** the cluster from [8.C4](19-chaos-node-loss.md). The Pending-drill manifests from [lab 6](06-four-ways-a-pvc-stays-pending.md), `~/p8/pending-*.yaml`. They were written on `pair-cp`, which [8.C4](19-chaos-node-loss.md) destroys, so copy them off first (`scp -r zain@10.10.10.130:p8 .`). Cases 3 and 4 need local-path and its `lp-wait` and `lp-now` StorageClasses, as in [lab 4](04-delayed-binding-observed.md).

## Why this matters

**This is a different activity from every lab before it.** Everything before it trains you on mechanism. This trains speed and correctness under a clock. Don't mix them, and **don't read source during this block**: [the phase's framing says why](../../phases/08-storage.md#cka-block).

A drill on a cluster you built is a drill on your memory of it, so start fresh. Use two nodes, not [`solo`](../../strands/lab-topologies.md#solo): the CKA weights troubleshooting and cluster architecture heavily, and one node can't drill cordon, drain or a node that has stopped reporting.

## Setup

### 1. Provision the cluster and a provisioner

Bring up `pair` with all five steps of [provisioning](../../strands/lab-topologies.md#provision). Then, from your workstation:

```sh
kubectl apply -f https://raw.githubusercontent.com/rancher/local-path-provisioner/v0.0.39/deploy/local-path-storage.yaml
kubectl -n local-path-storage rollout status deployment local-path-provisioner
kubectl get storageclass
```

:white_check_mark: **Expect:** both nodes `Ready`, and one StorageClass, `local-path`. It isn't the default. The exam cluster will have a provisioner too; task 1 is about the objects, not the install.

### 2. Set the context to the wrong namespace

```sh
kubectl create ns drill
kubectl create ns drill-other
kubectl config set-context --current --namespace=drill-other
```

:white_check_mark: **Expect:** `kubectl config view --minify -o jsonpath='{..namespace}'` prints `drill-other`. Every task works in `drill`. A task done in the wrong namespace fails.

### 3. Write the harness

Put the five Pending-drill manifests (`pending-1-no-pv`, `2a-no-class`, `2b-no-provisioner`, `3-unschedulable-pod`, `4-provisioner-fails`) in `pending/`, edited so that each PVC is named `stuck` and any pod is named `stuck`, in namespace `drill`. Then a script that applies one at random without showing you which:

```sh
cat > next-pending.sh <<'EOF'
#!/bin/sh
kubectl -n drill delete pvc/stuck pod/stuck --ignore-not-found --wait >/dev/null
kubectl apply -f "$(ls pending/*.yaml | shuf -n 1)" >/dev/null
echo "pvc/stuck is ready in drill. Start the clock."
EOF
chmod +x next-pending.sh
```

:white_check_mark: **Expect:** `./next-pending.sh` leaves a PVC `stuck` in `drill` that is `Pending`, and you can't tell from the output which cause you got.

## The harness

| | |
|---|---|
| **Clock** | Per task, below. Start it before you read the task, as the exam does. |
| **Docs** | Only what [the tab policy](../../strands/certs.md#tab-policy) permits. Nothing else open. |
| **Environment** | A cluster you didn't prepare by hand, with the context set to the wrong namespace. |
| **Pass mark** | Every task inside its clock, **twice in consecutive sessions.** One clean run is luck. |
| **Scoring** | Pass or fail per task. A task that needed a second look didn't pass, even if the object is right. |

The tasks are [the phase's own checklist](../../phases/08-storage.md#checklist), not a new set.

## Steps

### 1. StorageClass, PVC and pod, from memory: 4 minutes

Task: in namespace `drill`, create a StorageClass `fast` that uses the `rancher.io/local-path` provisioner with `WaitForFirstConsumer` binding, a 1Gi `ReadWriteOnce` PVC `data` from it, and a pod `app` that mounts it at `/data`. Check it is running and bound.

:white_check_mark: **Expect:** inside 4 minutes, `kubectl -n drill get pvc data` shows `Bound` and the pod is `Running`. This is the task that fails first, and it fails on typing speed, not on recall. That is the point of the clock.

### 2. Diagnose a `Pending` PVC from `describe` alone: 90 seconds each

```sh
./next-pending.sh
```

Start the clock, then `kubectl -n drill describe pvc stuck`. Say the cause and the fix out loud. Then check against the file that was applied. Repeat until each of the four causes has come up at least once.

:white_check_mark: **Expect:** each diagnosis inside 90 seconds, from `describe` and events alone. The `WaitForFirstConsumer` case is only right if you also named why the pod is `Pending`.

### 3. Recover a PVC stuck in `Terminating`: 3 minutes

Set it up, then stop and come back to it cold:

```sh
kubectl -n drill apply -f - <<'EOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: held}
spec:
  storageClassName: local-path
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 1Gi}}
---
apiVersion: v1
kind: Pod
metadata: {name: holder}
spec:
  containers:
  - name: c
    image: debian:trixie-slim
    command: ["sleep", "infinity"]
    volumeMounts: [{name: d, mountPath: /d}]
  volumes:
  - name: d
    persistentVolumeClaim: {claimName: held}
EOF
kubectl -n drill wait --for=condition=Ready pod/holder
kubectl -n drill delete pvc held --wait=false
```

Task: PVC `held` in `drill` won't delete. Make it go, without removing its finalizer by hand.

:white_check_mark: **Expect:** inside 3 minutes, you have found the `kubernetes.io/pvc-protection` finalizer, found the pod using the claim, and deleted the pod. The PVC then disappears on its own, as in [the finalizer deadlock](11-finalizer-deadlock.md). A `kubectl patch` of the finalizers is a fail, even if the PVC goes.

### 4. Then leave storage alone

Storage is **the smallest CKA domain, at 10%**, and you have just spent a month on it. Spend the rest of your exam time on the heavier domains: the weighting and the drill list are in [speed tactics](../../strands/certs.md#speed-tactics) and [practice resources](../../strands/certs.md#practice).

:white_check_mark: **Expect:** no more storage drills after the pass mark. Weights, exam mechanics, the currency test and the vouchers are all in [the certs strand](../../strands/certs.md#cka), not here.

## Takeaway

> Mechanism is the rest of the phase. This block is only speed: the same three tasks, against a clock, until two sessions in a row are clean.

## Write down

- [ ] Per session: which tasks passed, and the wall-clock for each. The trend is the signal, not any single run.

## Clean up

When the block ends:

```sh
ssh hopper
just tofu labs destroy
```

The exam result is [deliberately not a gate condition](../../phases/08-storage.md#gate).
