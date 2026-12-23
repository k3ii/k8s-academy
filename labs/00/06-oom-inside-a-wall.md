<a id="oom-inside-a-wall"></a>
# Chaos drill 0.C1 — OOMKilled while the host barely notices

!!! abstract "At a glance"
    **You will learn:** how to drive a process to an OOMKill with `memory.max` alone, which counter in `memory.events` proves it, and why the host's `free -m` hardly moves.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root (`sudo -i`). You need the no-internal-processes rule from [lab 5](05-move-a-process-into-a-cgroup.md).

## Why this matters

**Every eviction conversation from [P6](../../phases/06-kubelet-node.md) onward rests on this lab.** The guest has 2048MB, and the limit you're about to set is 50MB, so the host has no reason to notice. The process dies against a wall you built, not against a real shortage. Then you swap `memory.max` for `memory.high` and watch the same process slow down instead of dying. That pair is the mechanism under Kubernetes' request-versus-limit distinction.

## Steps

### 1. Build a parent and a leaf, and delegate memory

First check that the root delegates `+memory`:

```sh
cat /sys/fs/cgroup/cgroup.subtree_control
```

systemd normally has it there already. If not, add it as in [lab 5](05-move-a-process-into-a-cgroup.md). Then:

```sh
mkdir -p /sys/fs/cgroup/wall/leaf
echo +memory > /sys/fs/cgroup/wall/cgroup.subtree_control
```

:white_check_mark: **Expect:** both writes succeed, and `wall/leaf` now has a `memory.max` file.

**Why two directories:** the no-internal-processes rule now bites for real. A cgroup that delegates a controller may not also hold processes. So the limit and the process need separate directories.

### 2. Set the limit on the parent

```sh
echo 50M > /sys/fs/cgroup/wall/memory.max
```

:white_check_mark: **Expect:** `cat /sys/fs/cgroup/wall/memory.max` reads `52428800`. The limit is on the **parent**. The process will sit in the leaf underneath it.

### 3. Record a baseline

Before anything runs, write both of these down. You'll compare against them later.

```sh
free -m
cat /sys/fs/cgroup/wall/memory.events
```

:white_check_mark: **Expect:** `memory.events` lists its counters (`low`, `high`, `max`, `oom`, `oom_kill`), all at `0` in a fresh cgroup.

### 4. Move a dedicated shell into the leaf, then allocate

Start a new shell and move *that*, not your login shell:

```sh
bash
echo $$ > /sys/fs/cgroup/wall/leaf/cgroup.procs
python3 -c "x = bytearray(200*1024*1024)"    # or: tail /dev/zero
```

:white_check_mark: **Expect:** the allocation is killed. The shell itself survives.

??? info "Why a dedicated shell, and why the leaf"
    - Writing your PID into `wall` itself fails with `EBUSY`. You enabled a controller in its `subtree_control` in step 1, so it can no longer hold processes.
    - Your login shell belongs to a systemd session scope (`cat /proc/$$/cgroup` shows `session-*.scope`), which systemd manages. A child shell in your own leaf is a cgroup systemd has no opinion about.

### 5. Find the evidence

```sh
cat /sys/fs/cgroup/wall/memory.events
dmesg | tail
dmesg | grep -i 'killed process'
free -m
```

:white_check_mark: **Expect:**

- `oom_kill` went up by exactly one. `memory.events` is hierarchical, so the leaf's kill shows up in `wall`.
- `dmesg` names the process, its cgroup and the limit it hit. Look for `oom_memcg=/wall,task_memcg=/wall/leaf`.
- `free -m` moved by a few tens of megabytes at most, compared with step 3.

**Why:** `oom_memcg` is the limit that killed, and `task_memcg` is the cgroup that held the process. They are different directories, which is the split you built in step 1. And 50MB was never a shortage for a 2048MB guest, so the host didn't notice.

### 6. Read the memory counters after the kill

```sh
cat /sys/fs/cgroup/wall/memory.current /sys/fs/cgroup/wall/memory.peak
```

:white_check_mark: **Expect:** two numbers. `memory.current` is what the cgroup uses now. `memory.peak` is the highest it ever got, which is how close the process came to the limit before it died.

### 7. Swap `memory.max` for `memory.high`

```sh
echo max > /sys/fs/cgroup/wall/memory.max
echo 50M > /sys/fs/cgroup/wall/memory.high
```

Run the same allocation again from the dedicated shell, and watch what happens *differently*.

:white_check_mark: **Expect:** nothing is killed. The process is throttled and the kernel reclaims memory from it. `high` goes up instead of `oom_kill`. The process crawls instead of dying.

**Why:** `memory.high` is what makes "throttled but alive" a state that exists at all.

## Takeaway

> The process died against a wall you built, not against a scarcity.

## Write down

This is a [checklist item](../../phases/00-linux-primitives.md#checklist), and [the gate](../../phases/00-linux-primitives.md#gate) names it explicitly. If you can't produce it from memory, the phase is not finished.

- [ ] The exact `memory.events` line before and after.
- [ ] The `dmesg` line.
- [ ] One paragraph on why the host was unaffected.

??? question "Check yourself"
    In the `dmesg` line, `oom_memcg` and `task_memcg` differ. Which one holds the limit, and which one held the process?

    ??? success "Answer"
        `oom_memcg=/wall` is the cgroup whose limit was hit. `task_memcg=/wall/leaf` is the cgroup the killed process lived in.

## Clean up

`exit` the dedicated shell from step 4. Your login shell was never moved, so nothing of yours is left in the tree. Then remove the leaf first:

```sh
rmdir /sys/fs/cgroup/wall/leaf /sys/fs/cgroup/wall
```

`rmdir` fails while any process remains in a cgroup, and that is the check you want. Keep the guest up.
