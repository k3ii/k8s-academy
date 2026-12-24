<a id="the-sub-managers-named"></a>
# The kubelet has no main loop, so start with the list of things it is instead

!!! abstract "At a glance"
    **You will build:** a one-page inventory of the kubelet's sub-managers. For each one: the package that owns it, one sentence on what it does, and whether this phase reads it, watches it, or never touches it. You write it before you open any file in `pkg/kubelet/`.

    **Before you start:** no topology. Two clones and a text editor. Work on [`forge`](../../strands/lab-topologies.md#build-guest) beside the `~/src/kubernetes` clone [P5 made](../../phases/05-scheduler.md#m5-1), or on the Mac. Nothing in this phase comes before this lab. It rests on [Area 7's rule](../../strands/source-reading.md#area-7-kubelet): the kubelet has no file to enter through, so the map comes from the SIG's prose first.

## Why this matters

`kubelet.go` is over 140 KB, and nearly all of it wires the sub-managers together. Read it from line 1 and you read the wiring, which explains nothing about any one branch. This lab builds the map first, so you know which five branches this phase reads and why you can ignore the rest. [The next lab](02-one-pod-is-how-many-cri-calls.md) checks your first answer against a running node.

## Setup

### 1. Clone the two narrative sources

Both live outside `kubernetes/kubernetes`, and you need both for the whole phase:

```sh
ls ~/src/community || git clone --filter=blob:none https://github.com/kubernetes/community ~/src/community
ls ~/src/design-proposals-archive || git clone --filter=blob:none https://github.com/kubernetes/design-proposals-archive ~/src/design-proposals-archive
```

:white_check_mark: **Expect:** both directories exist under `~/src`.

**Why:** the archive is no longer maintained. For PLEG, eviction and the cgroup hierarchy it still holds the **only** narrative descriptions there are, which is why [Area 7](../../strands/source-reading.md#area-7-kubelet) starts with it rather than with code.

## Steps

### 1. Read the SIG's map

Read `~/src/community/contributors/devel/sig-node/kubelet.md` (item 1) end to end. It is 9.6 KB.

:white_check_mark: **Expect:** you can name the path a pod takes from the API to its pod worker, then through `SyncPod`, PLEG and the probes.

### 2. Build the inventory

Make a table with one row per manager: pod workers, PLEG, the status manager, the probe manager, the volume manager, the container manager (cgroups), the eviction manager, the image manager, and the pod-source config layer. Fill three columns: **package**, **one sentence**, **this phase**. The doc covers most of these directly. Fill the rest from this list.

:white_check_mark: **Expect:** about nine rows with the first two columns filled.

### 3. Fill the third column from the phase, not from a guess

Use [the phase's module list](../../phases/06-kubelet-node.md#modules). Exactly one function from `kubelet.go` is assigned in the whole phase. Find which one, and mark everything else in that file out of scope. Two managers on your list are read in [P8](../../phases/08-storage.md) instead. Mark them as owed, not as gaps.

:white_check_mark: **Expect:** most rows marked *not read this phase*.

**Why:** that proportion is the finding, not a disappointment. The kubelet is a supervisor tree, and this phase reads five of its branches.

### 4. Add the CRI split

Read `~/src/community/contributors/devel/sig-node/container-runtime-interface.md` (item 2). Add a second small table: `RuntimeService` versus `ImageService`, and which of your managers talks to which.

:white_check_mark: **Expect:** a two-row table. Image pulls go through `ImageService`; sandboxes and containers go through `RuntimeService`.

### 5. Answer what the sandbox is for

Answer [module 6.1's first reading question](../../phases/06-kubelet-node.md#m6-1): what is the sandbox (pause) container *for*? One line, in your own words, from the doc.

:white_check_mark: **Expect:** one sentence you are willing to be wrong about. [Lab 2](02-one-pod-is-how-many-cri-calls.md) either confirms it or gives you a better one.

## Takeaway

> The kubelet is a supervisor tree of sub-managers, not a program with a main loop. Map the branches before you read any of them.

## Write down

- [ ] The inventory, with the third column filled.
- [ ] The `RuntimeService` / `ImageService` table.
- [ ] Your one-line sandbox answer.

## Clean up

Nothing to delete. Keep both clones for the whole phase; four of the six modules cite the design-proposals archive. No topology was taken, so there is none to release.
