# Labs — Phase 7, networking, the L3/L4 datapath

34 hands-on labs, meant to be done in order. You map the four Kubernetes communication paths, then build a CNI plugin and run real pods on it. Then you follow one Service through kube-proxy's iptables and nftables rules, break NetworkPolicy and DNS on purpose, and write an eBPF program that drops a packet because of a map entry. The phase ends with Cilium replacing kube-proxy, and a capstone on a network you wrote.

!!! tip "How each lab works"
    Each lab starts with an **At a glance** box that lists what you'll learn and what must already be running, followed by a short **Why this matters**. Next come numbered **steps**. Each step is followed by a collapsed :white_check_mark: **Expect**: run the step, predict the result, then open it to check before moving on, and the key results get a one-line **Why**. Each lab ends with a **Takeaway**, a **Write down** checklist for your notes, and a **Clean up** section.

    Background on why each module exists is in the [Phase 7 reading](../../phases/07-networking.md). These pages hold only what you type and what you should see.

!!! note "Two build artifacts with no fast loop"
    [The build strand](../../strands/build-mechanics.md#artifact-table) lists both the CNI plugin and the eBPF program as on-node only, so there's no stage 1 to edit and rerun from outside. Two things stand in for it: a `cnitool` harness ([lab 7](07-what-replaces-stage-1.md)) and a veth in a namespace ([lab 28](28-a-counter-loaded-attached-read-detached.md)). Both only work because `forge` runs the same kernel as the nodes, which is why [lab 2](02-the-kernel-both-sides-must-share.md) checks that before anything is compiled.

## What's running when

| Labs | Environment | Inside the guests | Total of the [9.5GB ceiling](../../strands/lab-topologies.md#ceiling) |
|---|---|---|---|
| 1 | [`forge`](../../strands/lab-topologies.md#build-guest) only, with `ip netns` | | 1.5GB |
| 2–19 | [`pair`](../../strands/lab-topologies.md#pair) 5.0GB, built in lab 2 | | 6.5GB, 3.0GB to spare |
| 20 | `pair` | Chaos Mesh | 6.5GB |
| 21–30 | `pair` | plus MetalLB, 250–300Mi | 6.5GB |
| 31–33 | `pair` | Chaos Mesh **out**, Cilium **in** | 6.5GB |
| 34 | `pair`, then destroyed | | |

`forge` stays at 1536MB. The biggest compile here is `clang` on one small C file, well under [the 564 MiB the strand measured](../../strands/build-mechanics.md#measurements). What this phase needs from `forge` is its kernel, not its RAM.

!!! warning "Three tenants, one small cluster: the order is the fix"
    Chaos Mesh, MetalLB and Cilium would all want to be resident at once, and [the phase says](../../phases/07-networking.md#ecosystem) Cilium doesn't share this host with heavy tooling. So Chaos Mesh goes in at [lab 20](20-7c1-a-partition-named-by-path.md), both drills that need it finish by [lab 26](26-7c2-it-was-dns.md), and [lab 31](31-kube-proxy-replaced-by-map-lookups.md) uninstalls it before installing Cilium. If the worker is still tight after that, lab 31 names MetalLB as the next thing to remove.

**Two CNIs, one cluster, on purpose.** From [lab 10](10-the-plugin-the-kubelet-calls.md) to [lab 30](30-a-drop-decided-by-a-map-entry.md), your plugin owns the worker `.131` and the stock one owns the control plane `.130`. A cross-node failure becomes a comparison instead of an outage, `kubectl` keeps working while you break the worker's pod network, and [lab 23's](23-a-policy-nobody-enforces.md) negative result is guaranteed. Lab 31 ends the arrangement.

Cleaning up means deleting what the lab created, not tearing down `pair`. Some labs have special conditions:

- **Labs 1, 7, 8, 9 and 13** run on `forge` with a netns and the `cnitool` harness. `pair` stays up and idle.
- **Labs 28 and 29** are `forge`-only too. `pair` stays up, because [lab 30](30-a-drop-decided-by-a-map-entry.md) needs a real pod's veth.
- **Labs 22, 24 and 27** create nothing. Lab 24's predictions are committed to git and scored in [lab 32](32-the-prediction-scored-at-the-datapath.md).
- **Lab 2** builds `pair` only to compare two kernels. Both of its fixes are reprovisions, which is why it comes second.
- **Lab 29** stands in for [the strand's drill](../../strands/chaos.md#borrowed-drills) and says which failure only a real second kernel can produce.
- **Drills 7.C3 and 7.C4** use no chaos tooling. [The phase says why](../../phases/07-networking.md#chaos): reading the rule that broke is the exercise.
- **Lab 21** records a limit instead of working around it. A request from the Mac arrives NAT'd by the bastion, so the "preserved" client address is the bastion's.

## Module 7.1 — Networking from first principles, and EndpointSlice

Labs 1–6 · [Module reading](../../phases/07-networking.md#m7-1)

| # | Lab | What it shows |
|---|---|---|
| 1 | [The four communication paths, three of them already built in P0](01-the-four-paths-and-what-p0-wired.md) | The four paths mapped onto Phase 0's veth labs, so nothing here re-teaches a veth pair. |
| 2 | [`forge` and the nodes must share a kernel](02-the-kernel-both-sides-must-share.md) | **Builds `pair`.** The fix is a reprovision, so week four is the wrong time to find out. |
| 3 | [What the runtime hands a plugin](03-what-the-runtime-hands-a-plugin.md) | A real `ADD` captured by wrapping the installed binary: the spec as evidence, not prose. |
| 4 | [`Ready`, `Serving` and `Terminating` for five pod states](04-eleven-kilobytes-of-endpointslice.md) | Fifteen cells predicted from the comments, checked against a pod with a 90-second `preStop`. |
| 5 | [Shrink the slice limit to five](05-make-the-packing-visible.md) | EndpointSlice write amplification made visible on two nodes with one flag. |
| 6 | [A Service pointed outside the cluster, twice](06-the-api-that-is-being-deleted.md) | The mirroring controller, the `managed-by` values, and what KEP-4974 deprecates (it deletes nothing). |

## Module 7.2 — Build artifact 1: the CNI plugin

Labs 7–13 · [Module reading](../../phases/07-networking.md#m7-2)

| # | Lab | What it shows |
|---|---|---|
| 7 | [The fast loop for an artifact with no stage 1](07-what-replaces-stage-1.md) | Builds the harness, proves it with someone else's plugin, and names three things it can't test. |
| 8 | [Build artifact 1: `ADD`, `DEL`, and `cnitool` as judge](08-add-and-del-that-cnitool-accepts.md) | The plugin, with the gate made to fail twice on purpose before it may pass. |
| 9 | [An allocator, and the leak `DEL` cannot free](09-an-ipam-that-does-not-leak.md) | Frees by container ID, not address. A netns deleted without `DEL` leaks an address, which is why `GC` exists. |
| 10 | [Stage 2: real pods, addressed by your allocator](10-the-plugin-the-kubelet-calls.md) | **Your plugin takes over the worker.** Discovery order and three failure modes. |
| 11 | [Two nodes, two pod CIDRs, no route](11-two-nodes-two-pod-cidrs-no-route.md) | Each command maps to host-gw, overlay, BGP or eBPF, and none of it survives a reboot. |
| 12 | [A malformed result at the CRI seam](12-a-malformed-result-at-the-cri-seam.md) | The error shows in containerd first and the kubelet second. |
| 13 | [A second plugin in the chain](13-a-second-plugin-in-the-chain.md) | `prevResult` is exactly yours, `DEL` runs backwards, and a chained failure leaks an address. |

## Module 7.3 — The Service dataplane: kube-proxy

Labs 14–22 · [Module reading](../../phases/07-networking.md#m7-3)

| # | Lab | What it shows |
|---|---|---|
| 14 | [kube-proxy's model in six small files](14-the-model-files-before-the-machine.md) | The unit of work is a service port. Read the model before any backend. |
| 15 | [`reconciler.go`, cited](15-the-reconciler-and-its-packing-heuristic.md) | Phase 6's first owed citation, checked against the running commit. |
| 16 | [One ClusterIP followed to its `KUBE-SEP`](16-a-clusterip-followed-to-its-kube-sep.md) | Four chains, the probability arithmetic, and two hashes with different scopes. |
| 17 | [The same Service as a verdict map](17-the-same-service-as-a-verdict-map.md) | Switch to nftables and diff the dumps: two structural reasons, not "faster". |
| 18 | [The tracker between two syncs](18-the-tracker-between-two-syncs.md) | Phase 6's second owed citation, with `minSyncPeriod` widened to catch pending changes. |
| 19 | [7.C3 — one wrong DNAT](19-7c3-delete-one-endpoint-rule.md) | A third of requests failing with three `Ready` endpoints and no event anywhere. |
| 20 | [7.C1 — one partition, two primitives](20-7c1-a-partition-named-by-path.md) | **Installs Chaos Mesh.** Checks the strand's one-primitive-per-fault claim. |
| 21 | [An address that exists only as an ARP reply](21-an-address-claimed-by-arp.md) | **Installs MetalLB.** `externalTrafficPolicy` measured both ways. |
| 22 | [Three backends, one table](22-three-backends-one-table.md) | IPVS read, never run. Weight-zero draining is what the other two can't do. |

## Module 7.4 — NetworkPolicy and DNS

Labs 23–27 · [Module reading](../../phases/07-networking.md#m7-4)

| # | Lab | What it shows |
|---|---|---|
| 23 | [A policy nobody enforces](23-a-policy-nobody-enforces.md) | A perfect deny-all changes nothing, and nothing reports it. |
| 24 | [Ten policy questions, sealed](24-the-semantics-are-in-the-comments.md) | Predictions committed to git before an enforcer exists, scored in lab 32. |
| 25 | [One `curl` by name, counted in queries](25-a-name-resolved-in-five-hops.md) | The `ndots` trap measured, and DNS shown to be a client of the Service datapath. |
| 26 | [7.C2 — a resolver that lies](26-7c2-it-was-dns.md) | The checklist run against a fault most of its checks can't see. |
| 27 | [Three rules NetworkPolicy cannot express](27-adminnetworkpolicy-read-and-banked.md) | The cluster-scoped policy API read, three manifests written, and banked for Phase 10. |

## Module 7.5 — eBPF, and build artifact 2

Labs 28–30 · [Module reading](../../phases/07-networking.md#m7-5)

| # | Lab | What it shows |
|---|---|---|
| 28 | [Build artifact 2: five verbs, each proven](28-a-counter-loaded-attached-read-detached.md) | Load, attach, read, detach, plus the CO-RE program the kernel check exists to protect. |
| 29 | [The borrowed drill: a type-layout mismatch](29-a-mismatched-btf-and-the-two-ways-it-fails.md) | Loud at load, loud at attach, silent at read. Only the silent one is dangerous. |
| 30 | [A drop decided by a map entry](30-a-drop-decided-by-a-map-entry.md) | Your program on the veth your plugin made, at a hook that sees the ClusterIP, not the backend. |

## Module 7.6 — Cilium

Labs 31–33 · [Module reading](../../phases/07-networking.md#m7-6)

| # | Lab | What it shows |
|---|---|---|
| 31 | [The same DNAT, a third time](31-kube-proxy-replaced-by-map-lookups.md) | **Removes Chaos Mesh, installs Cilium.** One Service, three representations, from your saved dumps. |
| 32 | [Ten predictions opened and scored](32-the-prediction-scored-at-the-datapath.md) | Every miss traced to a citation, and which component actually answered each row. |
| 33 | [7.C4 — three policies that read correct](33-7c4-a-policy-that-reads-correct.md) | The over-allow is the slow one to find, because nothing is broken. |

## Capstone

Lab 34 · [Module reading](../../phases/07-networking.md#capstone)

| # | Lab | What it shows |
|---|---|---|
| 34 | [The capstone](34-the-capstone-a-network-you-wrote-and-a-drop-you-can-point-at.md) | A pod on your own plugin, a drop with a map entry behind it, and Phase 6's citations checked live. **It ends the cluster.** |

Labs 19, 20, 26 and 33 are the phase's [chaos drills](../../phases/07-networking.md#chaos), 7.C1 to 7.C4. Their titles carry the drill number.
