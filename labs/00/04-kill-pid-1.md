<a id="kill-pid-1"></a>
# Kill PID 1 and take the namespace with it

!!! abstract "At a glance"
    **You will learn:** PID 1 in a namespace is not an ordinary process. Killing it kills every other process in that namespace. The kernel enforces this, not an init system.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up from [lab 1](01-uts-namespace.md), and you are root (`sudo -i`). Open a second SSH session on the host too.

## Why this matters

Every container has a PID 1, and it plays by different rules. Signals that would stop any other process can be silently ignored, and when PID 1 dies, everything else in the namespace dies with it. Your hand-made container in [the capstone](../../phases/00-linux-primitives.md#capstone) runs its workload as PID 1, so it inherits both rules.

## Steps

### 1. Start a namespace with two children

```sh
unshare --pid --fork --mount-proc bash
sleep 3600 & sleep 3600 &
ps aux
```

:white_check_mark: **Expect:** `ps aux` shows your shell as PID 1, plus the two `sleep`s.

### 2. Try to kill PID 1 from inside

As PID 1, send `SIGKILL` to yourself:

```sh
kill -9 1
```

:white_check_mark: **Expect:** nothing happens. The shell keeps running, and so do the `sleep`s.

**Why:** the kernel drops signals sent to PID 1 by its own children unless PID 1 installed a handler for them. This is why a naive `kill -TERM 1` inside a container is silently ignored, and why `docker stop` waits and then escalates.

### 3. Kill PID 1 from the host

In the second session, count the `sleep`s and list the PID namespaces:

```sh
ps -eo pid,ppid,comm | grep -c sleep
lsns -t pid
ps aux | grep sleep
```

Find the namespace shell's host PID, then `kill -9` it. Run the three commands again.

:white_check_mark: **Expect:**

- The kill works, and both `sleep`s die with the shell.
- The `sleep` count drops, and the namespace is gone from `lsns -t pid`.

**Why:** `SIGKILL` to the namespace's init reaps the whole namespace.

### 4. Kill a child from inside

Repeat step 1. Then, from *inside*, send `kill -9` to one of the `sleep`s by its namespace-local PID (from `ps aux`).

:white_check_mark: **Expect:** that `sleep` dies normally. Ordinary signalling is unaffected. Only PID 1 is special.

## Takeaway

> A container's processes cannot outlive its PID 1. And from inside the namespace, PID 1 ignores any signal it has no handler for.

## Write down

- [ ] A container image whose entrypoint is a shell that does not forward signals will not stop cleanly.
- [ ] A container's processes cannot outlive its PID 1.

??? question "Check yourself"
    A container ignores `docker stop` for ten seconds, then dies. Its entrypoint is a shell script that starts `my-app` without `exec`. What happened?

    ??? success "Answer"
        The shell is PID 1 and has no handler for `SIGTERM`, so the kernel dropped the signal. After the wait, `docker stop` escalated to `SIGKILL`, which killed PID 1 and with it the whole namespace.

## Clean up

`exit` the namespace shell from step 4. Confirm no stray `sleep` survives:

```sh
pgrep -a sleep
```

Keep the guest up for [the cgroups module](05-move-a-process-into-a-cgroup.md).
