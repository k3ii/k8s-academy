<a id="cpu-max-throttles"></a>
# CPU limits throttle; they never kill

!!! abstract "At a glance"
    **You will learn:** `cpu.max` withholds CPU time. It never terminates anything. The only place the loss shows up is `throttled_usec` in `cpu.stat`.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root (`sudo -i`). The guest has two vCPUs, so "half a core" is a quarter of the box. You need [lab 6](06-oom-inside-a-wall.md) fresh in mind for the comparison.

## Why this matters

A process at its memory limit is dead. A process at its CPU limit is slow and healthy. That difference is why CPU limits are contentious in Kubernetes and memory limits are not, and you'll come back to it in [P6](../../phases/06-kubelet-node.md). The trouble with CPU throttling is that it's invisible: a CPU-limited workload looks healthy on every axis a liveness probe can reach.

## Steps

### 1. Create the cgroup

`+cpu` must be delegated from the parent. Check `cat /sys/fs/cgroup/cgroup.subtree_control`, and add it as in [lab 5](05-move-a-process-into-a-cgroup.md) if it's missing.

```sh
mkdir /sys/fs/cgroup/slow
```

:white_check_mark: **Expect:** `/sys/fs/cgroup/slow/cpu.max` and `cpu.stat` exist.

### 2. Limit it to half a core

```sh
echo "50000 100000" > /sys/fs/cgroup/slow/cpu.max
cat /sys/fs/cgroup/slow/cpu.max
```

:white_check_mark: **Expect:** `50000 100000`. That is 50ms of runtime in every 100ms period, or half a core.

### 3. Time the same work outside and inside

First read the counters:

```sh
cat /sys/fs/cgroup/slow/cpu.stat    # usage_usec nr_periods nr_throttled throttled_usec
```

Time a fixed amount of work from your login shell (outside the cgroup). Pick a count that takes a few seconds here:

```sh
time bash -c 'for ((i=0; i<3000000; i++)); do :; done'
```

Then start a dedicated shell, move it into `slow` as in [lab 6](06-oom-inside-a-wall.md), and run the same work:

```sh
bash
echo $$ > /sys/fs/cgroup/slow/cgroup.procs
time bash -c 'for ((i=0; i<3000000; i++)); do :; done'
```

**Why a fixed count:** a timed benchmark like `openssl speed -seconds 5` always runs for 5 seconds, so `time` shows the same wall-clock either way. You'd have to compare its throughput instead.

Read `cpu.stat` again from your login shell.

:white_check_mark: **Expect:**

- Inside the cgroup, `real` is roughly twice what it was outside, while `user` stays about the same. The work is the same; it just gets half the CPU.
- `nr_throttled` and `throttled_usec` have climbed.
- No signal is delivered, and nothing appears in `dmesg`.

**Why:** the process's own view of the world is identical. It simply isn't scheduled for part of each period.

### 4. Remove the limit and repeat

```sh
echo "max 100000" > /sys/fs/cgroup/slow/cpu.max
```

Repeat step 3's benchmark inside the cgroup, and compare the wall-clock.

:white_check_mark: **Expect:** the unlimited run is faster. Throttled, the same work took roughly twice the wall-clock.

### 5. Leave it at the limit for a minute

Set `cpu.max` back to `"50000 100000"`. Start a busy loop in the dedicated shell (`sh -c 'while :; do :; done'`) and leave it for a minute. From your login shell, watch:

```sh
cat /sys/fs/cgroup/slow/cpu.stat
cat /sys/fs/cgroup/slow/cpu.max
uptime                              # load average rises; nothing dies
cat /sys/fs/cgroup/slow/memory.events
```

:white_check_mark: **Expect:**

- `nr_throttled` and `throttled_usec` climb steadily.
- The load average rises, but nothing is killed.
- `memory.events` is untouched.

## Takeaway

> Memory limit: `SIGKILL`, immediate, from the kernel, with a `dmesg` line. CPU limit: throttling, gradual, silent, visible only in `cpu.stat`.

## Write down

- [ ] The two failure shapes side by side, as in the takeaway. You'll re-derive this in [P6](../../phases/06-kubelet-node.md) as the reason CPU limits are contentious and memory limits are not.

??? question "Check yourself"
    A pod's liveness probe passes, but its requests are slow. Where on the node would you look to see whether a CPU limit is the cause?

    ??? success "Answer"
        `cpu.stat` in the pod's cgroup. If `nr_throttled` and `throttled_usec` are climbing, the limit is withholding CPU time. Nothing else will show it.

## Clean up

Kill the busy loop and `exit` the dedicated shell, so no process is left in the cgroup. Then:

```sh
rmdir /sys/fs/cgroup/slow
```

Keep the guest up.
