<a id="pid-namespace-and-proc"></a>
# `ps` lies until you remount `/proc`

!!! abstract "At a glance"
    **You will learn:** a new PID namespace renumbers processes, but `ps` still shows the host's processes until the namespace gets its own `/proc`.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up from [lab 1](01-uts-namespace.md), and you are root (`sudo -i`).

## Why this matters

The PID namespace and the mount namespace are separate things. This is the first place that separation bites. `ps` doesn't ask the kernel for a process list directly. It reads `/proc`, and `/proc` is a mount. So any tool that reports on processes is only as isolated as the `/proc` it reads.

## Steps

### 1. Enter a PID namespace without `--mount-proc`

```sh
unshare --pid --fork bash
ps aux
ps aux | wc -l
echo $$
```

:white_check_mark: **Expect:**

- `ps aux` lists every process on the box, with host PIDs. `wc -l` gives the host's count.
- `echo $$` prints `1`. Compare that with the PID `ps` reports for the same shell.

**Why:** `ps` is not lying about the kernel. It reads `/proc`, which is still the *host's* `/proc` mount, and that mount reports host PIDs.

### 2. Redo it with `--mount-proc`

```sh
exit
unshare --pid --fork --mount-proc bash
ps aux
ps aux | wc -l
echo $$
ls /proc | head
ls -l /proc/self/ns/pid /proc/self/ns/mnt
```

:white_check_mark: **Expect:**

- `ps aux` shows two processes (`wc -l` gives two or three lines).
- `echo $$` prints `1`.
- Both the `pid` and `mnt` namespace links differ from the host's.

**Why:** `--mount-proc` unshares the mount namespace as well and mounts a fresh `procfs`. The kernel renders `procfs` from the *reader's* PID namespace.

### 3. Find the same shell from the host

From a second session on the host, find the shell you started in step 2 and read *its* PID.

:white_check_mark: **Expect:** an ordinary host PID, not `1`. One process, two numbers, and both are correct.

## Takeaway

> `/proc` is a mount, not a namespace. A tool that reads processes from `/proc` sees whichever PID namespace that mount was made for.

## Write down

- [ ] One sentence on why `/proc` is a mount and not a namespace, and what that means for any tool that reports on processes.
- [ ] The PID row in your seven-namespaces table.

??? question "Check yourself"
    In step 1, why does `echo $$` print `1` while `ps` shows host PIDs?

    ??? success "Answer"
        `$$` comes from the kernel, which answers in the shell's own PID namespace. `ps` reads the host's `/proc` mount, which reports host PIDs.

## Clean up

`exit`. Nothing persists: the namespace dies with its last process, and the `procfs` mount dies with the mount namespace. Keep the guest up.
