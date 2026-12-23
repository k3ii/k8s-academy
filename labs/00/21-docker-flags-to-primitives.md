<a id="docker-flags-to-primitives"></a>
# Every container flag, mapped to the primitive it sets

!!! abstract "At a glance"
    **You will build:** a table that maps the container flags you'd otherwise type to the exact file, syscall or command in [your own script](20-container-from-scratch.md) that does the same thing.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, with `contain.sh` from [lab 20](20-container-from-scratch.md) running, so you can point at live state, not at the script text.

## Why this matters

This is [the phase's second gate condition](../../phases/00-linux-primitives.md#gate), and it's separate from the first. A container that runs proves the mechanism works. This table proves you can name it. Most rows are quick. The few that resist are the lesson, because one of them is the first concrete answer to *what does Kubernetes actually add*.

## Steps

### 1. List the flags

Start from these, and add any others you've met:

`--memory`, `--memory-swap`, `--cpus`, `--pids-limit`, `--cap-drop` / `--cap-add`, `--privileged`, `--network`, `--hostname`, `--read-only`, `--tmpfs`, `--pid=host`, `--volume`, `--user`, `--security-opt seccomp=`, `--restart`.

:white_check_mark: **Expect:** a list of at least these fifteen flags, one per table row.

### 2. Fill in three columns for each flag

| Flag | Primitive it sets | Line of `contain.sh` |
|---|---|---|
| e.g. `--memory` | a file path, a syscall, or an `ip`/`mount` command | the line that does it |

If your script doesn't implement a flag, say so honestly in the third column.

:white_check_mark: **Expect:** most rows resolve to one file under `/sys/fs/cgroup` or one `unshare` flag.

### 3. Work out the three rows with no single primitive

These are the interesting rows. For each, say what supplies the missing part:

- `--restart`: nothing in the kernel does this.
- `--volume`: a bind mount, plus a propagation decision from [lab 15](15-mount-propagation.md).
- `--privileged`: a bundle, as you found in [lab 19](19-the-privileged-delta.md).

:white_check_mark: **Expect:** **`--restart` has no kernel primitive at all.** Keep that row.

**Why:** supervision isn't a container feature. That is exactly the gap a controller fills.

### 4. Verify five rows against the running container

Check at least five rows against live state, not from memory. Read the cgroup files, the `Cap` line, the mounts and the namespace inode:

```sh
cat /sys/fs/cgroup/<name>/memory.max /sys/fs/cgroup/<name>/pids.max /sys/fs/cgroup/<name>/cpu.max
grep ^Cap /proc/<pid>/status
findmnt -N <pid> -o TARGET,SOURCE,PROPAGATION
readlink /proc/<pid>/ns/pid /proc/1/ns/pid       # equal under --pid=host, different otherwise
```

:white_check_mark: **Expect:** the values match what `contain.sh` set. The two `pid` namespace inodes differ, because your container has its own PID namespace.

### 5. Go the other way, from a Pod spec

Pick these three Pod-spec fields and follow each one down to the same primitive:

- `resources.limits.memory`
- `securityContext.capabilities.drop`
- `hostPID: true`

For each, name the component that performs the write.

:white_check_mark: **Expect:** each field lands on a primitive already in your table, and you can name who writes it.

## Takeaway

> Most container flags are one file or one syscall. `--restart` is none, because supervision is what a controller adds.

## Write down

- [ ] Commit the finished table next to `contain.sh`.
- [ ] The three hard rows, and what supplies the missing part of each.

[The gate's](../../phases/00-linux-primitives.md#gate) standard: for any container flag a reader names, you can point at the primitive it sets. The test is a reader picking a row at random, not you reciting the ones you remember.

??? question "Check yourself"
    A container is started with `--restart=always`, and its process is killed. Which part of the system brings it back?

    ??? success "Answer"
        Not the kernel. A userspace supervisor (the container engine) notices the exit and starts it again. In Kubernetes, that supervision job moves to the kubelet and the controllers.

## Clean up

Stop `contain.sh` and run its cleanup. Keep the guest up for [the last lab](22-find-your-container-in-config-json.md), which needs no cluster and no container.
