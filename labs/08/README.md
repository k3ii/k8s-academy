# Labs — Phase 8, storage

20 hands-on labs, meant to be done in order. You predict PV binding before you read the logs, watch delayed binding delay something, and follow one volume down to a line in the node's mount table. Then you write a CSI driver that passes `csi-sanity` with no Kubernetes anywhere, deploy it behind its sidecars, and break storage six ways, slowly. The phase ends with a timed CKA drill block on a cluster you didn't build.

!!! tip "How each lab works"
    Each lab starts with an **At a glance** box that lists what you'll learn and what must already be running, followed by a short **Why this matters**. Next come numbered **steps**. Each step is followed by a collapsed :white_check_mark: **Expect**: run the step, predict the result, then open it to check before moving on, and the key results get a one-line **Why**. Each lab ends with a **Takeaway**, a **Write down** checklist for your notes, and a **Clean up** section.

    Background on why each module exists is in the [Phase 8 reading](../../phases/08-storage.md). These pages hold only what you type and what you should see.

!!! note "Module 8.1 has no lab"
    [Module 8.1](../../phases/08-storage.md#m8-1) is the CSI spec, read before any Kubernetes code. Its answers are checked for you in [lab 12](12-csi-driver-sanity.md), where `csi-sanity` fails a driver that got idempotency wrong.

## What's running when

| Labs | Environment | Inside the guests | Total of the [9.5GB ceiling](../../strands/lab-topologies.md#ceiling) |
|---|---|---|---|
| 1–3 | [`pair`](../../strands/lab-topologies.md#pair) 5.0GB, built in lab 1 | | 6.5GB with [`forge`](../../strands/lab-topologies.md#build-guest), 3.0GB to spare |
| 4–6 | `pair` | plus `local-path-provisioner`, from lab 4 | 6.5GB |
| 7–9 | `pair` | plus `csi-driver-host-path`, from lab 7 | 6.5GB |
| 10–11 | `pair` | plus `external-snapshotter`, from lab 10 | 6.5GB |
| 12 | `forge` only; `pair` stays up, idle | | 6.5GB |
| 13 | `pair` | plus your CSI driver and its sidecars | 6.5GB |
| 14–18 | `pair` | plus Chaos Mesh, from lab 14 | 6.5GB |
| 19 | `pair`, then destroyed | | |
| 20 | a **fresh** `pair` | nothing of yours | 6.5GB |

`pair` comes up once in lab 1 and stays up through lab 19, which ends it on purpose. `forge` stays at 1536MB. Its one job here is building the driver in [lab 12](12-csi-driver-sanity.md), which needs no cluster at all.

**The host total never moves; the worker fills up.** Everything this phase installs runs on the 2048MB worker, because the control plane is tainted. That includes Chaos Mesh, which tolerates no taints and so can only inject faults on the worker. Every drill puts its victim pod there for that reason.

!!! warning "Three components the original costing missed"
    `csi-driver-host-path` ([lab 7](07-volume-to-mount-trace.md)) is a plugin pod with its sidecars, the first real CSI driver in the phase, so lab 7 has a CSI mount to trace. `external-snapshotter` ([lab 10](10-snapshot-and-restore.md)) is a CRD set plus a controller Deployment. Chaos Mesh ([lab 14](14-chaos-slow-disk.md)) is the [minimised install](../../strands/chaos.md#install). All three stay up once installed. If the worker gets tight, remove the snapshot controller after lab 11; nothing later uses it.

Cleaning up means deleting what the lab created, not tearing down `pair`. Some labs have special conditions:

- **Labs 1–3** share six hand-made PVs and a default StorageClass `manual`. Lab 3's Clean up removes them.
- **Labs 4 and 5** show what local-path can't do: it needs a node, so `Immediate` binding fails, and it ignores `allowedTopologies`. Lab 5 builds the zone mismatch from hand-made PVs instead.
- **Lab 6** saves its five Pending setups under `~/p8/` on `pair-cp`. Copy them off before [lab 19](19-chaos-node-loss.md); [lab 20](20-cka-drill-block.md) reuses them.
- **Lab 7's** arrow diagram is reused by [lab 8](08-umount-under-a-running-pod.md), the capstone, and the checklist. Lab 8 breaks the exact mount lab 7 traced.
- **Lab 11** does the wrong fix on purpose, then goes and finds the orphan it created.
- **Labs 7–10** run on `csi-driver-host-path`, because local-path can't expand or snapshot. Lab 11 goes back to local-path.
- **Lab 13** leaves your driver deployed in namespace `academy-build`, with the StorageClass `toy-csi`. [8.C3](16-chaos-detach-failure.md) adds a fault flag to it, and one of the capstone's two traces runs through your own `CreateVolume`.
- **Labs 16 to 19** use no chaos tooling. A flag in your own driver, a pod that fills an emptyDir, `systemctl restart` and `qm stop` say exactly what the fault is, and [the strand says why](../../strands/chaos.md#cannot-express).
- **Lab 20** is a different activity: a clock, not a mechanism. Don't read source during it.

## Module 8.2 — PV/PVC binding, by hand

Labs 1–3 · [Module reading](../../phases/08-storage.md#m8-2)

| # | Lab | What it shows |
|---|---|---|
| 1 | [Predict which PV a PVC will bind to](01-predict-the-bind.md) | **Builds `pair`.** `findBestMatchForClaim` turned into five predictions you can get wrong. |
| 2 | [A released PV does not return to the pool](02-released-not-available.md) | The reclaim policy is the only thing between a namespace delete and lost data. |
| 3 | [Binding is reconciled state, not a transaction](03-rewrite-a-claimref.md) | The bind broken from both sides: there is no atomic moment in it. |

## Module 8.3 — Delayed binding, and why it lives in the scheduler

Labs 4–6 · [Module reading](../../phases/08-storage.md#m8-3)

| # | Lab | What it shows |
|---|---|---|
| 4 | [Delayed binding, observed delaying something](04-delayed-binding-observed.md) | **Installs `local-path-provisioner`.** A PVC waiting for a pod that doesn't exist yet. |
| 5 | [Build the failure that delayed binding prevents](05-zone-mismatch-by-construction.md) | The zone-mismatch incident, constructed on two nodes. |
| 6 | [Induce all four causes of a Pending PVC, then diagnose each in 90 seconds](06-four-ways-a-pvc-stays-pending.md) | The phase's most reusable reflex. The cause is often not storage. |

## Module 8.4 — The node side: attach, stage, publish

Labs 7–8 · [Module reading](../../phases/08-storage.md#m8-4)

| # | Lab | What it shows |
|---|---|---|
| 7 | [Follow one volume down to a mount line](07-volume-to-mount-trace.md) | **Installs `csi-driver-host-path`.** The PVC-to-`findmnt` arrow diagram the capstone requires. |
| 8 | [Unmount a volume out from under a running pod](08-umount-under-a-running-pod.md) | The container keeps its own copy of the mount, so only the host's view goes empty, and the kubelet never notices. |

## Module 8.5 — Expansion, snapshots and finalizers

Labs 9–11 · [Module reading](../../phases/08-storage.md#m8-5)

| # | Lab | What it shows |
|---|---|---|
| 9 | [Expansion is two phases, and you can get stuck between them](09-expansion-two-phase.md) | The `csi-resizer` sidecar does the controller half, the kubelet the node half. KEP-1790 recovery (GA in 1.34) is the instructive part. |
| 10 | [Snapshot a volume, destroy the source, restore from it](10-snapshot-and-restore.md) | **Installs `external-snapshotter`.** The two-object pattern again, out of tree. |
| 11 | [A PVC that will not delete, cleared correctly](11-finalizer-deadlock.md) | The wrong fix done on purpose, then the orphan it left found. |

## Build artifact — a CSI driver

Labs 12–13 · [Module reading](../../phases/08-storage.md#artifact)

| # | Lab | What it shows |
|---|---|---|
| 12 | [A CSI driver that passes `csi-sanity`, with no Kubernetes anywhere](12-csi-driver-sanity.md) | Stage 1 on `forge`: the curriculum's only fully objective gate outside the exams. |
| 13 | [Deploy the driver with its sidecars and provision a volume with it](13-csi-driver-in-cluster.md) | Stage 2, in `academy-build`. Your binary never watches the API; the sidecars do. Without `Bidirectional` propagation, data lands on the node's root disk. |

## Chaos drills

Labs 14–19 · [Module reading](../../phases/08-storage.md#chaos)

| # | Lab | What it shows |
|---|---|---|
| 14 | [8.C1 — a slow disk under a live workload](14-chaos-slow-disk.md) | **Installs Chaos Mesh.** A pod that's `Running`, `Ready` and useless at once. |
| 15 | [8.C2 — I/O errors on a fraction of calls](15-chaos-io-errors.md) | Partial failure, which the API reports as nothing at all. |
| 16 | [8.C3 — make your own driver refuse to unstage](16-chaos-detach-failure.md) | No chaos tool can express this. The fault is a flag in your own code. |
| 17 | [8.C5 — fill the disk](17-chaos-disk-fill.md) | An emptyDir filler crosses the hard `nodefs.available` threshold. Image and container GC run before any pod is evicted. |
| 18 | [8.C6 — restart the kubelet with mounts held](18-chaos-kubelet-restart.md) | What reconstruction recovers after a restart, and what KEP-3756 changed. |
| 19 | [8.C4 — lose a node with a volume attached](19-chaos-node-loss.md) | The drill the gate names. A manual `qm stop`, then a 6-minute force-detach that no flag shortens. **It ends the cluster.** |

## CKA drill block

Lab 20 · [Module reading](../../phases/08-storage.md#cka-block)

| # | Lab | What it shows |
|---|---|---|
| 20 | [The CKA drill block, as a timed harness](20-cka-drill-block.md) | On a fresh `pair`: a clock, a task list and a pass mark. |

The [capstone](../../phases/08-storage.md#capstone) has no lab of its own. It's a written trace of one PVC, bound and mounted, built from labs 1–13.

The drills run in lab order 8.C1, 8.C2, 8.C3, 8.C5, 8.C6, 8.C4, so that 8.C4 can end the cluster. Their titles carry the drill number.
