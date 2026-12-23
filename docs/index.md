---
hide:
  - navigation
  - toc
---

# k8s-academy

**A self-paced Kubernetes curriculum, from zero to control-plane depth.** You take Kubernetes apart one layer at a time with your own hands, follow one request down the whole stack, and then put it back together as a platform.

[Start with Phase 0 :material-arrow-right:](labs/00/README.md){ .md-button .md-button--primary }
[Browse all labs](labs/README.md){ .md-button }

## Two things you run yourself

<div class="grid cards" markdown>

-   :material-flask-outline:{ .lg .middle } **[Labs](labs/README.md)**

    ---

    357 hands-on labs in 13 phases. Each lab tells you what you'll learn, gives you numbered steps with an expected result after each one, and ends with a takeaway and a clean-up.

    [:octicons-arrow-right-24: Go to the labs](labs/README.md)

-   :material-book-open-page-variant:{ .lg .middle } **[Blogwalk](blogwalk/README.md)**

    ---

    Eleven years of the Kubernetes blog (795 posts, 2015 to 2026), read one by one. Some posts still run. The ones that broke teach the most. Optional: it gates no lab.

    [:octicons-arrow-right-24: Start the walk](blogwalk/README.md)

</div>

## The path

The phases come in three stages:

| Stage | Phases | What you do |
|---|---|---|
| **Descend** | [0](labs/00/README.md) – [10](labs/10/README.md) | Remove one layer of abstraction at a time: Linux, etcd, the API, controllers, scheduler, node, network, storage, mesh and security |
| **Synthesise** | [11](labs/11/README.md) | Follow one request down the whole stack |
| **Rebuild** | [12](labs/12/README.md) | Put the abstraction back, as a platform |

The labs also prepare you for three certifications: **CKAD** after [Phase 1](labs/01/README.md), **CKA** after [Phase 8](labs/08/README.md) and **CKS** after [Phase 10](labs/10/README.md).

## The lab environment

Everything runs on one small homelab: a single Proxmox VE node running Debian 13 guests, with about 9.5GB of RAM to spend. Only one cluster runs at a time, and it's torn down quickly. Some topics need no cluster at all. A small lab is a feature, not a limit: resource pressure, OOM kills and eviction cascades are on the syllabus, and a small machine produces them for real.

??? info "Where the reference material lives"
    Each phase has a reading file that explains why each module exists, what to read, and the question to answer. Each lab links to its module. The phase files, strands and research notes are on [GitHub](https://github.com/k3ii/k8s-academy).
