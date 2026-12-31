# Labs — Phase 0, Linux and container primitives

22 hands-on labs, meant to be done in order. You build a container by hand from kernel primitives: namespaces, cgroups, veth pairs, overlayfs, `pivot_root`, capabilities and seccomp.

!!! tip "How each lab works"
    Each lab starts with an **At a glance** box that lists what you'll learn and what must already be running, followed by a short **Why this matters**. Next come numbered **steps**. Each step is followed by a collapsed :white_check_mark: **Expect**: run the step, predict the result, then open it to check before moving on, and the key results get a one-line **Why**. Each lab ends with a **Takeaway**, a **Write down** checklist for your notes, and a **Clean up** section.

    Background on why each module exists is in the [Phase 0 reading](../../phases/00-linux-primitives.md). These pages hold only what you type and what you should see.

## What's running

**One guest runs every lab.** [`bare`](../../strands/lab-topologies.md#bare) comes up in lab 1 and is destroyed at the end of lab 22. It uses 2.0GB of the [9.5GB budget](../../strands/lab-topologies.md#ceiling), which makes it the cheapest environment in the curriculum. That's deliberate, because in this phase you fork-bomb it, fill its disk and run it out of memory. **Every lab runs as root**, so run `sudo -i` once per session.

!!! warning "Clean up after every lab"
    In this phase, cleaning up means tidying the guest, not destroying it. Labs leave behind namespaces, cgroups, mounts, loop devices and `iptables` rules on a guest that stays up for weeks. A leftover `MASQUERADE` rule or `netem` qdisc can quietly break a lab four steps later, so don't skip the **Clean up** section.

## Module 0.1 — Namespaces, one at a time

Labs 1–4 · [Module reading](../../phases/00-linux-primitives.md#m0-1)

| # | Lab | What it shows |
|---|---|---|
| 1 | [One flag, one thing hidden](01-uts-namespace.md) | The smallest possible namespace, so the first thing learned is that a flag isolates *one* axis. |
| 2 | [`ps` lies until you remount `/proc`](02-pid-namespace-and-proc.md) | The PID and mount namespaces are separate, and this is the first place that costs you. |
| 3 | [A namespace is a file you can point at](03-namespaces-are-inodes.md) | Turns "in the same namespace" from a phrase into an inode comparison. |
| 4 | [Kill PID 1 and take the namespace with it](04-kill-pid-1.md) | Why `docker stop` waits, and why a container's processes cannot outlive its init. |

## Module 0.2 — Cgroups v2: the resource walls

Labs 5–8 · [Module reading](../../phases/00-linux-primitives.md#m0-2)

| # | Lab | What it shows |
|---|---|---|
| 5 | [Membership is a write to a file](05-move-a-process-into-a-cgroup.md) | The delegation direction, which makes every "why does `memory.max` not exist" question self-answering. |
| 6 | [0.C1 — OOMKilled while the host barely notices](06-oom-inside-a-wall.md) | **The sentence every eviction conversation for the next ten months rests on.** The gate names it. |
| 7 | [CPU limits throttle; they never kill](07-cpu-max-throttles.md) | The other failure shape: silent, gradual, and invisible to every probe. |
| 8 | [0.C3 — fork-bomb a wall you built](08-exhaust-the-pid-limit.md) | Containment rather than performance — and the reason P0 gets a guest it may destroy. |

## Module 0.3 — Network namespaces and veth

Labs 9–12 · [Module reading](../../phases/00-linux-primitives.md#m0-3)

| # | Lab | What it shows |
|---|---|---|
| 9 | [Three things must be true before a ping crosses](09-link-address-route.md) | Three distinct errors, so a broken pod network is diagnosable from the symptom alone. |
| 10 | [A bridge is what replaces N² cables](10-a-bridge-for-three.md) | A bridge per node, a veth per pod — the pod-network model, in miniature and by hand. |
| 11 | [The namespace reaches the internet through one NAT rule](11-masquerade-out.md) | `-j MASQUERADE` is the whole of pod egress, and its failure looks nothing like a routing failure. |
| 12 | [0.C2 — sever a link, then merely delay it](12-cut-a-link-then-slow-it.md) | The delayed case is the dangerous one, and it is where `netem` stops being a chaos CRD. |

## Module 0.4 — Root filesystems, layers and mount propagation

Labs 13–16 · [Module reading](../../phases/00-linux-primitives.md#m0-4)

| # | Lab | What it shows |
|---|---|---|
| 13 | [Predict which layer a write lands in](13-overlayfs-by-hand.md) | Copy-up and whiteouts — image layering with the marketing removed. |
| 14 | [The old root has to become unreachable](14-pivot-root-vs-chroot.md) | Performs the `chroot` escape, then makes the same code fail. |
| 15 | [Predict whether a mount crosses the boundary](15-mount-propagation.md) | Three modes, three answers, and a failure mode that produces no error at all. |
| 16 | [0.C4 — the writable layer fills](16-fill-the-upper-layer.md) | Reads keep working, copy-up fails worst, and `df` describes the wrong thing. |

## Module 0.5 — Capabilities, seccomp and what "privileged" means

Labs 17–19 · [Module reading](../../phases/00-linux-primitives.md#m0-5)

| # | Lab | What it shows |
|---|---|---|
| 17 | [Drop one capability, lose one syscall](17-drop-a-capability.md) | Root is not a capability set, and the bounding set is the ceiling. |
| 18 | [A filter that kills on a syscall](18-seccomp-one-syscall.md) | `SIGSYS` versus `EPERM` — why a seccomp denial usually looks like an unexplained crash. |
| 19 | [Find one operation only the privileged version can do](19-the-privileged-delta.md) | Turns `privileged: true` from a scary phrase into a specific list. |

## Capstone

Labs 20–21 · [Module reading](../../phases/00-linux-primitives.md#capstone)

| # | Lab | What it shows |
|---|---|---|
| 20 | [A container with no container runtime](20-container-from-scratch.md) | **The capstone.** Six primitives, one script, verified from outside on every axis. |
| 21 | [Every container flag, mapped to its primitive](21-docker-flags-to-primitives.md) | The second gate condition, and it finds the one flag with no kernel primitive at all. |

## Ecosystem: the OCI runtime spec

Lab 22 · [Module reading](../../phases/00-linux-primitives.md#ecosystem)

| # | Lab | What it shows |
|---|---|---|
| 22 | [Find your script inside the OCI runtime spec](22-find-your-container-in-config-json.md) | A runtime is a program that reads that JSON and makes the calls you just made. |

??? info "Notes on coverage"
    - **[Module 0.6](../../phases/00-linux-primitives.md#m0-6) has no lab.** It's reading only, and the phase file says so. It isn't a gap in this index.
    - **Lab 22 needs no guest.** It uses only a spec and a `git clone`, so you can do it on your Mac, or after `bare` is destroyed.
