<a id="move-a-process-into-a-cgroup"></a>
# Membership is a write to a file

!!! abstract "At a glance"
    **You will learn:** you put a process in a cgroup by writing its PID into `cgroup.procs`, one PID per write. The tree refuses the write if it would break the no-internal-processes rule.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root (`sudo -i`). Have the answer to [Module 0.2's reading question](../../phases/00-linux-primitives.md#m0-2) on `cgroup.controllers` versus `cgroup.subtree_control`. Without it, the last two steps look like a permissions bug.

## Why this matters

Namespaces hide things. Cgroups limit things. Every limit in the next three labs (memory, CPU, PIDs) is a file inside a cgroup directory, and none of them applies until a process is in that directory. This lab shows how a process gets there, and the two rules that decide which files exist and which writes succeed.

## Steps

### 1. Confirm you are on cgroup v2 only

```sh
mount | grep cgroup
```

:white_check_mark: **Expect:** one `cgroup2` mount on `/sys/fs/cgroup`, and no `cgroup` (v1) mounts.

:warning: **If you see v1 mounts**, stop. The guest was not built to [the baseline](../../strands/lab-topologies.md#provision).

### 2. Create a cgroup

```sh
mkdir /sys/fs/cgroup/demo
ls /sys/fs/cgroup/demo
```

:white_check_mark: **Expect:** the directory is already full of files. The kernel created them without you asking.

### 3. Move a process into it

```sh
sleep 3600 &
PID=$!
echo $PID > /sys/fs/cgroup/demo/cgroup.procs
cat /sys/fs/cgroup/demo/cgroup.procs
```

:white_check_mark: **Expect:** `cgroup.procs` lists the `sleep`'s PID.

### 4. Confirm the move from the process's side

```sh
cat /proc/$PID/cgroup
```

:white_check_mark: **Expect:** `0::/demo`.

**Why:** one line, one hierarchy. That is the whole difference from v1, where each controller had its own hierarchy.

### 5. See which controllers `demo` can use

```sh
cat /sys/fs/cgroup/cgroup.controllers
cat /sys/fs/cgroup/cgroup.subtree_control    # what the parent delegates down
cat /sys/fs/cgroup/demo/cgroup.controllers   # what this cgroup can therefore use
```

`demo` has no controllers until the parent delegates them:

```sh
echo "+memory +cpu +pids" > /sys/fs/cgroup/cgroup.subtree_control
cat /sys/fs/cgroup/demo/cgroup.controllers
```

:white_check_mark: **Expect:** after the write, `demo/cgroup.controllers` lists `memory`, `cpu` and `pids`.

:warning: **If `demo` already had them before the write**, systemd got there first: it enables these controllers in the root's `subtree_control` at boot. The write is then a no-op, and the rule still holds. The root delegated them, so `demo` can use them.

**Why:** a cgroup's `cgroup.controllers` is empty until its *parent* enables the controller in `subtree_control`. So `memory.max` doesn't exist as a file until you delegate `+memory` downward.

### 6. Break the no-internal-processes rule

Make `demo` a parent. Move the `sleep` down into the child first, because `demo` can't delegate a controller while it holds a process itself:

```sh
mkdir /sys/fs/cgroup/demo/inner
echo $PID > /sys/fs/cgroup/demo/inner/cgroup.procs
echo +memory > /sys/fs/cgroup/demo/cgroup.subtree_control
```

Now try to put a second process directly in `demo`:

```sh
sleep 3600 &
PID2=$!
echo $PID2 > /sys/fs/cgroup/demo/cgroup.procs
```

:white_check_mark: **Expect:** the write fails with `Device or resource busy` (`EBUSY`), not `Permission denied` (`EPERM`).

**Why:** once a controller is enabled, a cgroup with children may not hold processes itself.

## Takeaway

> A parent enables controllers for its children, never for itself.

## Write down

- [ ] The delegation direction in one line (the takeaway above).
- [ ] What `0::/demo` in `/proc/<pid>/cgroup` tells you that a v1 listing would have spread over eight lines.

??? question "Check yourself"
    You create `/sys/fs/cgroup/app` and there is no `memory.max` file in it. What is missing?

    ??? success "Answer"
        The parent hasn't delegated memory. Add `+memory` to `/sys/fs/cgroup/cgroup.subtree_control`, and the file appears.

## Clean up

```sh
kill $PID $PID2
rmdir /sys/fs/cgroup/demo/inner /sys/fs/cgroup/demo
```

`rmdir` fails while any process remains in the cgroup, and that is the check you want. Keep the guest up.
