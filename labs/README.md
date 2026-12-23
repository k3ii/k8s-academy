# Labs

357 hands-on labs in 13 phases. You start with Linux primitives and work down to the control plane, then back up to a platform. Each lab is one page that you can finish in a single sitting.

## How a lab works

Every lab page has the same shape, so after the first one you know where to look:

| Section | What it gives you |
|---|---|
| **At a glance** | What you'll learn or build, and what must already be running |
| **Why this matters** | A short paragraph on why this lab exists and where it leads |
| **Steps** | Numbered commands. Each step ends with :white_check_mark: **Expect**, so you can check your result before moving on |
| **Takeaway** | The one sentence to remember |
| **Write down** | A short checklist for your notes |
| **Clean up** | What to delete, and whether the environment stays up for the next lab |

Optional detail (resource notes, background reading, self-checks) is in collapsed boxes. Open them when you want more.

!!! tip "Do the labs in order"
    Labs within a phase build on each other, and most leave something running for the next one. Phases can be started on their own, but each one assumes the skills from the phases before it.

## The phases

<div class="grid cards" markdown>

-   :material-linux:{ .lg .middle } **[Phase 0 · Linux and container primitives](00/README.md)**

    ---

    Build a container by hand from namespaces, cgroups, veth, overlayfs and seccomp. **22 labs**

-   :material-console:{ .lg .middle } **[Phase 1 · Operate a cluster](01/README.md)**

    ---

    Stand up a cluster with kubeadm, then run workloads, Services, Ingress, Helm and kustomize. Kept deliberately shallow. **26 labs** · CKAD

-   :material-database:{ .lg .middle } **[Phase 2 · etcd internals](02/README.md)**

    ---

    MVCC and revisions, Raft, watch, compaction and defrag, then failure and recovery. **29 labs**

-   :material-api:{ .lg .middle } **[Phase 3 · API machinery](03/README.md)**

    ---

    Hand-start an apiserver, follow the write path, build webhooks and CRDs, and starve APF. **45 labs**

-   :material-sync:{ .lg .middle } **[Phase 4 · Controllers & reconciliation](04/README.md)**

    ---

    The reconcile loop: build an operator by hand, then with kubebuilder. Finalizers, GC and leader election. **34 labs**

-   :material-calendar-check:{ .lg .middle } **[Phase 5 · Scheduler](05/README.md)**

    ---

    Write a scheduler from scratch, then read the real cycle, the queue and preemption. **37 labs**

-   :material-server:{ .lg .middle } **[Phase 6 · kubelet, the node and observability](06/README.md)**

    ---

    PLEG, QoS and the OOM killer, eviction, node-allocatable and observability. **29 labs**

-   :material-lan:{ .lg .middle } **[Phase 7 · Networking, the L3/L4 datapath](07/README.md)**

    ---

    Write a CNI plugin, then kube-proxy, NetworkPolicy, DNS, eBPF and Cilium. **34 labs**

-   :material-harddisk:{ .lg .middle } **[Phase 8 · Storage](08/README.md)**

    ---

    The CSI contract, PV/PVC binding by hand, delayed binding, and expansion and snapshots. **20 labs** · CKA

-   :material-transit-connection-variant:{ .lg .middle } **[Phase 9 · Service mesh & L7](09/README.md)**

    ---

    Envoy first, then sidecar interception, xDS, mTLS and workload identity, and ambient mode. **25 labs**

-   :material-shield-lock:{ .lg .middle } **[Phase 10 · Security & supply chain](10/README.md)**

    ---

    Authorization as attack surface, pod and node hardening, supply chain, and runtime detection with Falco. **26 labs** · CKS

-   :material-vector-link:{ .lg .middle } **[Phase 11 · Synthesis](11/README.md)**

    ---

    Trace one `kubectl run` through every layer you have taken apart, then re-read real postmortems. **12 labs**

-   :material-layers-triple:{ .lg .middle } **[Phase 12 · GitOps & platform engineering](12/README.md)**

    ---

    GitOps, progressive delivery, golden paths, multi-tenancy and platform APIs. **18 labs**

</div>

## The lab environment

All labs run on one small homelab: a single Proxmox node with about 9.5GB of RAM to spend. Only one cluster runs at a time. Each lab links to the [topology](../strands/lab-topologies.md#topologies) it needs, instead of repeating the setup.
