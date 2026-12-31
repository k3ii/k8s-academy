# Labs — Phase 1, Operate a cluster (deliberately shallow)

26 hands-on labs, meant to be done in order. You stand up a two-node cluster by hand with `kubeadm`, then run workloads on it, expose them with Services and Ingress, package them with kustomize and Helm, and break each piece on purpose. The phase ends with the CKAD.

!!! tip "How each lab works"
    Each lab starts with an **At a glance** box that lists what you'll learn and what must already be running, followed by a short **Why this matters**. Next come numbered **steps**. Each step is followed by a collapsed :white_check_mark: **Expect**: run the step, predict the result, then open it to check before moving on, and the key results get a one-line **Why**. Each lab ends with a **Takeaway**, a **Write down** checklist for your notes, and a **Clean up** section.

    Background on why each module exists is in the [Phase 1 reading](../../phases/01-operate-shallow.md). These pages hold only what you type and what you should see.

!!! note "Shallow on purpose"
    Every lab here has a deeper version somewhere in Phases 2 to 10, and each lab says where. Resist the descent. That's what the next nine phases are for.

## What's running when

| Labs | Environment | Notes |
|---|---|---|
| 1–23 | [`pair`](../../strands/lab-topologies.md#pair): a control plane at `.130` and a worker at `.131` | About 5GB. Built in lab 1 and kept up throughout |
| 14–23 | plus MetalLB and ingress-nginx | Installed in lab 14 and left running. About 250Mi across the two nodes |
| 24 | `pair`, then destroyed | Lab 24 ends the cluster on purpose |
| 25 | [`forge`](../../strands/lab-topologies.md#build-guest) only | No cluster needed |
| 26 | a **fresh** `pair` | One you didn't build by hand |

The CNI is **Flannel**, not Cilium. That's a decision about memory, not a preference. [Lab 1](01-provision-and-kubeadm-init.md) explains it.

!!! warning "Clean up after every lab"
    Cleaning up means deleting what the lab created, not tearing down the cluster. [A fresh provision costs minutes](../../strands/lab-topologies.md#teardown), so `pair` stays up from lab 1 to lab 24. Lab 23 is the phase's memory peak, and its resource notes say what to scale down if it gets tight.

## Module 1.1 — Stand up a control plane by hand

Labs 1–4 · [Module reading](../../phases/01-operate-shallow.md#m1-1)

| # | Lab | What it shows |
|---|---|---|
| 1 | [A two-node cluster, stood up by hand](01-provision-and-kubeadm-init.md) | You build the parts, not a one-command distro. A `NotReady` node isn't always broken. |
| 2 | [The map of what kubeadm left on disk](02-what-kubeadm-generated.md) | **A gate condition, and the file Phase 3 reads.** There are three CAs, not one. |
| 3 | [Two control planes, one flag list](03-static-pod-flags-vs-local-up.md) | The difference between a dev control plane and a real one is almost all security. |
| 4 | [1.C4 — move the apiserver's manifest out of the directory](04-static-pod-blip.md) | A kubelet watches a directory. That's how Kubernetes runs itself. |

## Module 1.2 — The object model

Labs 5–7 · [Module reading](../../phases/01-operate-shallow.md#m1-2)

| # | Lab | What it shows |
|---|---|---|
| 5 | [Who writes each half of an object](05-spec-status-ownership.md) | Spec and status are split for reconciliation. The two objects that break the pattern show why. |
| 6 | [What resourceVersion does and does not promise](06-resourceversion-moves.md) | Two allowed uses, three forbidden ones, and a `Conflict` you cause on purpose. |
| 7 | [Write a lie into status and time the correction](07-stomp-the-status.md) | Switch a controller off and the reconcile loop becomes visible by its absence. |

## Module 1.3 — Workloads

Labs 8–13 · [Module reading](../../phases/01-operate-shallow.md#m1-3)

| # | Lab | What it shows |
|---|---|---|
| 8 | [Predict the ReplicaSet counts at every step](08-rolling-update-predictions.md) | Predict the counts, don't just watch them. The empty ReplicaSet that's kept is a clue for later. |
| 9 | [Three probes, three different consequences](09-probes-three-kinds.md) | Only a failing readiness probe leaves the pod `Running` with no restarts, which is the one you can miss. |
| 10 | [The same ConfigMap, two ways in](10-config-as-env-and-volume.md) | One way updates in place, the other can't. A Secret mount is Phase 0's `tmpfs`. |
| 11 | [The P0 capability drop, as a manifest field](11-drop-a-capability-in-a-manifest.md) | The same mechanism as Phase 0, written as YAML. You prove it with `capsh`. |
| 12 | [Five workload kinds, chosen by the forcing property](12-choose-the-workload-shape.md) | Pick the right shape for each job, and see the tolerations a DaemonSet gets for free. |
| 13 | [1.C1 — delete a pod that something is watching](13-delete-a-managed-pod.md) | **The gate names this one.** Which controller brings it back, and which two values it compared. |

## Module 1.4 — Services, Ingress and access

Labs 14–17 · [Module reading](../../phases/01-operate-shallow.md#m1-4)

| # | Lab | What it shows |
|---|---|---|
| 14 | [One Deployment, four exposures](14-four-ways-to-expose.md) | Installs MetalLB and ingress-nginx, then removes each component in turn. |
| 15 | [A readiness probe, followed to an endpoint list](15-endpointslice-drains.md) | Five hops and one race. The race is why `preStop` hooks exist. |
| 16 | [Why a short name costs extra DNS queries](16-dns-from-a-pod.md) | `ndots:5` makes every external name fail once per search suffix first, and that's by design. |
| 17 | [1.C2 — an empty endpoint list, from `describe` alone](17-break-the-endpoints.md) | Four causes, your own triage order, and the one cause it misses. |

## Module 1.5 — Helm and kustomize

Labs 18–21 · [Module reading](../../phases/01-operate-shallow.md#m1-5)

| # | Lab | What it shows |
|---|---|---|
| 18 | [Two overlays over one base](18-kustomize-base-and-overlays.md) | kustomize's generator hash, and why Helm has to fake it with a checksum annotation. |
| 19 | [A chart with a subchart, a helper and a real conditional](19-author-a-helm-chart.md) | The chart the capstone installs, checked with `--dry-run=server`, not `helm lint`. |
| 20 | [Find the release on the cluster and read it](20-helm-upgrade-and-release-state.md) | A release is a gzipped Secret. Decode it by hand. |
| 21 | [Delete something Helm created and watch nothing happen](21-helm-does-not-reconcile.md) | Helm converges when you run it, not as time passes. That's the case for GitOps. |

## Chaos drill

Lab 22 · [Module reading](../../phases/01-operate-shallow.md#chaos)

| # | Lab | What it shows |
|---|---|---|
| 22 | [1.C3 — wedge a rollout, then recover it](22-botch-a-rollout-and-roll-back.md) | Three ways to break a rollout, ranked by how long each takes to spot. |

## Capstone

Labs 23–24 · [Module reading](../../phases/01-operate-shallow.md#capstone)

| # | Lab | What it shows |
|---|---|---|
| 23 | [Three services, one `helm install`, in a browser](23-the-multi-service-app.md) | **The capstone's first half.** `--wait` is the honest test, and startup order is what fails it. |
| 24 | [The one-page incident note](24-the-incident-note.md) | **The capstone's second half.** The note format later phases build on. It ends the cluster. |

## Module 1.6 — The Go primer

Lab 25 · [Module reading](../../phases/01-operate-shallow.md#m1-6)

| # | Lab | What it shows |
|---|---|---|
| 25 | [One program that exercises every primer construct](25-the-go-primer-program.md) | Takes Go off the table before Phase 2. The race detector finds something first time. |

## CKAD drill block

Lab 26 · [Module reading](../../phases/01-operate-shallow.md#ckad-block)

| # | Lab | What it shows |
|---|---|---|
| 26 | [The CKAD drill block, as a timed harness](26-ckad-drill-block.md) | A different activity. Success is beating a clock, not understanding a mechanism. |
