<a id="three-backends-one-table"></a>
# Three backends, one table, and the one of them you will never run

!!! abstract "At a glance"
    **You will learn:** which of kube-proxy's three backends can drain a connection, and what in the API exists because something can.

    **You will build:** a comparison of the three backends across six axes. You measured two of them in [labs 16](16-a-clusterip-followed-to-its-kube-sep.md)–[18](18-the-tracker-between-two-syncs.md); the other four come from the KEPs and the source.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued and idle. You need [labs 16](16-a-clusterip-followed-to-its-kube-sep.md), [17](17-the-same-service-as-a-verdict-map.md) and [18](18-the-tracker-between-two-syncs.md) for the two measured columns, and [lab 4](04-eleven-kilobytes-of-endpointslice.md) for the `Serving`/`Terminating` split. This lab creates nothing.

## Why this matters

**IPVS is read and not run**, deliberately. [KEP-5495](../../strands/source-reading.md#area-5-networking) deprecates it, and [the phase's header row](../../phases/07-networking.md) says comparative-only. Switching a third backend on to read `ipvsadm -Ln` would cost a rollout and teach a data structure nobody will be asked to operate. What IPVS *does* still teach is a capability the other two lack, and that lesson survives the deprecation.

## Steps

### 1. Read the four sources

| Item | The question |
|---|---|
| KEP-265 | The virtual-server / real-server model, the schedulers, and **what `ipset` is doing there**. IPVS mode still writes iptables rules; the KEP says which ones and why. |
| `pkg/proxy/ipvs/graceful_termination.go` | The small interesting file. How does a connection to an endpoint that is going away end? Find what is done to the real server's *weight*, and what happens to connections already established. |
| KEP-5495 | The deprecation's stated reasons. One is about maintenance and one is about capability parity; note which capability the KEP admits is not at parity. |
| KEP-3866 | Re-read the motivation section only, now that you have both dumps. It is the clearest account of the iptables backend's scaling problems in the corpus, and it reads differently after [lab 17](17-the-same-service-as-a-verdict-map.md). |

:white_check_mark: **Expect:** one written answer per row. For `graceful_termination.go`: the real server's weight is set to `0`, and it is deleted only once its active and inactive connection counts reach zero.

### 2. Fill in the table

Four rows are citations and two are your own measurements. Mark which is which; a table where you can't tell them apart is worth less than one where you can.

| Axis | iptables | IPVS | nftables |
|---|---|---|---|
| how a ClusterIP is dispatched | | | |
| cost of one endpoint change, in what is written to the kernel | **measured** ([18](18-the-tracker-between-two-syncs.md)) | | **measured** ([18](18-the-tracker-between-two-syncs.md)) |
| endpoint selection mechanism | **measured** ([16](16-a-clusterip-followed-to-its-kube-sep.md)) | | **measured** ([17](17-the-same-service-as-a-verdict-map.md)) |
| does it still need iptables/nftables rules for anything | | | |
| can an established connection outlive its endpoint's removal | | | |
| status as of the current release | | | |

:white_check_mark: **Expect:** every cell filled and each marked as measured or cited. The last row: IPVS deprecated in 1.35 (kube-proxy logs a deprecation warning at startup), nftables GA, iptables still the default.

### 3. Explain the fifth row

:white_check_mark: **Expect:** the fifth row is the one worth the lab.

- **IPVS** holds per-real-server state, so removing an endpoint can mean *setting its weight to zero*: no new connections, while existing ones are allowed to finish.
- **iptables and nftables** choose a backend once per new connection, and conntrack carries the rest of that connection. An endpoint is in the ruleset or it is not. There is no handle that means "drain".

### 4. Name the consumer of `Serving`

`EndpointConditions.Serving` exists so that a consumer can be told *this endpoint is terminating and still answering*. **Who is that consumer?**

:white_check_mark: **Expect:** a two-part answer.

- **All three backends** read it, but only in one narrow way: when a Service has no ready endpoints, kube-proxy falls back to endpoints that are serving and terminating (`pkg/proxy/topology.go`). Only IPVS can also *drain* gradually, with weight zero.
- **Things that are not kube-proxy at all.** That is the point of [lab 6's](06-the-api-that-is-being-deleted.md) `managed-by` label and of [Cilium's](31-kube-proxy-replaced-by-map-lookups.md) arrival at the end of this phase.

### 5. Explain the fourth row

:white_check_mark: **Expect:** a mild surprise. IPVS mode does not replace iptables. It adds a virtual-server table in front of it and keeps rules for masquerading and for the packet-mark path.

**Why it matters:** "IPVS instead of iptables" is a simplification the KEP itself does not make.

## Takeaway

> Three backends, one model. Only IPVS has a per-backend weight it can set to zero, and that is why the API grew a way to say "terminating but still serving".

## Write down

- [ ] The table, with its measured and cited cells marked.
- [ ] The drain answer, and who consumes `Serving`.
- [ ] One sentence on what [KEP-5343's](../../strands/source-reading.md#area-5-networking) default switch means for a cluster running IPVS today.
- [ ] A note that this is an extra claim beyond the phase's three [falsifiable claims](../../phases/07-networking.md#checklist), and the only one whose evidence is entirely on paper.

## Clean up

Nothing was created.

**The topology stays.** [Module 7.4](../../phases/07-networking.md#m7-4) starts at [lab 23](23-a-policy-nobody-enforces.md) with a negative result.

??? info "Resource notes"
    Reading only. Nothing added.
