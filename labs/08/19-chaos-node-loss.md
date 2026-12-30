<a id="chaos-node-loss"></a>
# Chaos drill 8.C4 — lose a node with a volume attached

!!! abstract "At a glance"
    **You will learn:** how long the cluster takes to give up on a volume attached to a dead node, what governs each part of that time, and why the volume doesn't come back on another node in this lab.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [8.C6](18-chaos-kubelet-restart.md), with your driver deployed. **This drill ends the cluster.** Have [module 8.4's reading answer](../../phases/08-storage.md#m8-4) to hand.

## Why this matters

This is [drill 8.C4](../../phases/08-storage.md#chaos). **It is the drill to spend real time on.** It is the storage failure you are most likely to meet in production, its duration is surprising, and it can't be scripted. **[The gate](../../phases/08-storage.md#gate) names it explicitly**: if you can't explain the delay and name what governs it, the phase isn't finished.

The fault is manual. [Chaos Mesh has no native node-failure kind](../../strands/chaos.md#cannot-express), and Litmus's substitute wants an SSH private key in a Secret, which is a hazard worth reading about rather than running. Here you run `qm stop` on Proxmox, which is as real as node loss gets.

## Setup

### 1. Run a pod on the worker with your driver's volume

A Deployment, so you can watch the controller try to replace the pod:

```sh
kubectl create ns c4
kubectl apply -f - <<'EOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: data, namespace: c4}
spec:
  storageClassName: <your driver's StorageClass>
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 1Gi}}
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: holder, namespace: c4}
spec:
  replicas: 1
  selector: {matchLabels: {app: holder}}
  template:
    metadata: {labels: {app: holder}}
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
kubectl -n c4 rollout status deployment holder
kubectl -n c4 get pods -o wide
```

:white_check_mark: **Expect:** one pod `Running` on `pair-worker`.

### 2. Record the attachment state before the fault

```sh
kubectl get volumeattachment -o wide
kubectl get node pair-worker -o jsonpath='{.status.volumesInUse}{"\n"}{.status.volumesAttached}{"\n"}'
kubectl get pv $(kubectl -n c4 get pvc data -o jsonpath='{.spec.volumeName}') -o jsonpath='{.spec.nodeAffinity}{"\n"}'
```

:white_check_mark: **Expect:**

- One `VolumeAttachment` for `pair-worker`, `ATTACHED` `true`, and the volume in both `volumesInUse` and `volumesAttached`.
- An empty `nodeAffinity`. Your driver reports no topology, so its PVs aren't pinned to a node in the API. The data still is: it lives in a directory on the worker's disk.

:warning: **If there is no `VolumeAttachment`:** your driver's `CSIDriver` has `attachRequired: false` (see [8.C3](16-chaos-detach-failure.md)). Run the drill anyway and follow `volumesInUse` in place of the attachment.

## Steps

### 1. Open the watches

One terminal each, with timestamps. Keep them running through every step:

```sh
kubectl get nodes -w | while read l; do echo "$(date +%T) $l"; done
kubectl get volumeattachment -o wide -w | while read l; do echo "$(date +%T) $l"; done
kubectl -n c4 get pods -o wide -w | while read l; do echo "$(date +%T) $l"; done
```

:white_check_mark: **Expect:** both nodes `Ready`, one attachment, one `Running` pod.

### 2. Stop the worker

The worker's vmid is its last octet, `131`:

```sh
ssh hopper
date +%T; qm stop 131
```

:white_check_mark: **Expect:** the command returns at once. Write down the time; it is zero on your clock.

### 3. Mark the node going `NotReady`

```sh
kubectl describe node pair-worker | sed -n '/Taints/,/Unschedulable/p;/Conditions/,/Addresses/p'
```

:white_check_mark: **Expect:** about 50 seconds after zero, the node goes `NotReady` and its conditions turn `Unknown` with `Kubelet stopped posting node status`. The taints `node.kubernetes.io/unreachable:NoExecute` and `:NoSchedule` appear.

**Why 50 seconds:** that is the controller manager's `--node-monitor-grace-period` default in 1.35.

### 4. Mark the pod's deletion

```sh
kubectl -n c4 get pods -o custom-columns=NAME:.metadata.name,NODE:.spec.nodeName,DELETED:.metadata.deletionTimestamp,STATUS:.status.phase
```

:white_check_mark: **Expect:** about 5 minutes after the taint, the pod gets a `deletionTimestamp` and shows `Terminating`. It stays `Terminating`. The Deployment creates a replacement, which stays `Pending`.

**Why 5 minutes:** every pod gets a default toleration for `unreachable:NoExecute` with `tolerationSeconds: 300`. When it runs out, the taint manager deletes the pod. Nothing can finish that deletion: the kubelet that would confirm the container stopped is dead.

**Why `Pending`:** `pair-cp` is tainted, and `pair-worker` is unreachable. Read the replacement's events to confirm it.

### 5. Watch the `VolumeAttachment` not move

Wait 10 minutes past the pod's deletion timestamp:

```sh
kubectl get volumeattachment -o wide
kubectl get node pair-worker -o jsonpath='{.status.volumesInUse}{"\n"}'
```

:white_check_mark: **Expect:** still `ATTACHED` `true`, and the volume still in `volumesInUse`. **Left alone, it stays like this for ever.**

**Why:** the attach/detach controller only detaches a volume when no pod on that node wants it. A pod that is `Terminating` still counts until its containers are confirmed stopped, and no one can confirm that now. The 6-minute force-detach timer you read about hasn't even started.

### 6. Force-delete the stuck pod

This is the operator's move: you are telling the API that the pod is gone, which only you know.

```sh
date +%T
kubectl -n c4 delete pod <the Terminating pod> --grace-period=0 --force
kubectl -n kube-system logs -l component=kube-controller-manager -f | grep -i detach
```

:white_check_mark: **Expect:** about 6 minutes after the force-delete, the controller logs `this volume is not safe to detach, but maxWaitForUnmountDuration expired, force detaching`, and the `VolumeAttachment` is deleted.

**Why 6 minutes:** the controller waits for the kubelet to report the volume unmounted. On an unhealthy node it gives up after `maxWaitForUnmountDuration`, a hard-coded 6 minutes in `attach_detach_controller.go`. No flag sets that time. The only related flag is `--disable-force-detach-on-timeout` (default `false`), which turns the force-detach off completely. Compare with your module 8.4 answer: `--attach-detach-reconcile-sync-period` (default `1m`) re-checks attachments, but it is not what sets this delay.

### 7. Add up the timeline

Fill in the wall-clock from zero.

:white_check_mark: **Expect:** roughly:

| Event | After zero | Governed by |
|---|---|---|
| Node `NotReady`, taints added | ~50s | `--node-monitor-grace-period` (50s) |
| Pod `Terminating` | ~5m50s | default `tolerationSeconds: 300` |
| Pod gone from the API | never, until you force-delete it | nothing: an operator decision |
| `VolumeAttachment` deleted | force-delete + ~6m | `maxWaitForUnmountDuration` (6m, hard-coded) |

### 8. Reason about reattachment

The phase's original framing asks how long until the volume is reattached elsewhere. **In this lab it never is, and that's the more useful answer.**

:white_check_mark: **Expect:** the replacement is still `Pending`, even with the attachment gone. Every backend here (`hostPath`, `local-path-provisioner` and your own driver) is node-local. A `local-path` PV carries node affinity for the dead node, so its pod can never schedule elsewhere. Your driver's PV carries none, so a pod could be placed on another node, but the data it expects is in a directory on a powered-off disk.

**Measure the detach timeline, which is real. Reason about the reattachment, which you can't observe here.** Don't add a topology to chase it: the blocker is storage locality, not node count.

### 9. Start the node and watch it reconcile

```sh
ssh hopper
date +%T; qm start 131
```

:white_check_mark: **Expect:** the node returns to `Ready` within a couple of minutes, and the unreachable taints go. The kubelet finds the old pod's container and mounts with no pod in the API, and cleans them up. The `Pending` replacement schedules on `pair-worker`, a new `VolumeAttachment` appears, and the pod starts with its data intact.

## Takeaway

> A dead node pins its volumes until a person declares its pods gone. The timers only start after that: 50 seconds to notice, 5 minutes to evict, and 6 minutes to force-detach once the pod is truly deleted. With node-local storage, a detach doesn't move the data.

## Write down

- [ ] The timeline with timestamps, and what governs each part.
- [ ] Why the `VolumeAttachment` never cleared until you force-deleted the pod.
- [ ] One paragraph on why node-local storage turns a node failure into a data-placement problem. The gate asks for exactly this.

??? question "Check yourself"
    What could an operator do instead of force-deleting pods one at a time, when they know a node is gone for good?

    ??? success "Answer"
        Put the `node.kubernetes.io/out-of-service=nodeshutdown:NoExecute` taint on the node (GA since 1.28). Pods without a matching toleration are deleted at once, even the ones that are `Terminating`. The attach/detach controller then detaches their volumes immediately, without the 6-minute wait. Like the force-delete, it is a claim that the node is really down, and only the operator can make it.

## Clean up

The phase's cluster ends here:

```sh
ssh hopper
just tofu labs destroy
```

Then clear the build caches too, per [the disk arithmetic](../../strands/build-mechanics.md#p5-split): run `go clean -modcache` and `docker system prune` on `forge`.
