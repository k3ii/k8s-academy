<a id="exhaust-the-pid-limit"></a>
# Chaos drill 0.C3 — fork-bomb a wall you built

!!! abstract "At a glance"
    **You will learn:** `pids.max` turns a fork bomb into a local event. Inside the cgroup, `fork()` returns `EAGAIN`. The rest of the guest keeps forking normally, and you can point at where the blast stops.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root (`sudo -i`). You need the `EBUSY` lesson from [the OOM drill](06-oom-inside-a-wall.md).

## Why this matters

**This lab is why P0 gets its own guest.** Run it on anything shared and you will take that machine out. Run it here and the worst case is one `tofu apply`. A runaway workload that forks without end is a denial of service for everything else on the box. `pids.max` is the wall that keeps it to one cgroup, and `cgroup.kill` is how a runtime clears out a container that won't stop itself.

## Setup

### 1. Open a second SSH session now

Become root in it too. You need it *before* step 3. If something goes wrong, it's your way back in.

!!! danger "Set the limit before you fork"
    Set `pids.max` *before* you fork, and read it back to check. A fork bomb outside the cgroup will exhaust the guest's global `kernel.pid_max`, and you will not get a shell back.

## Steps

### 1. Create the cgroup, with `+pids` from the root

```sh
cat /sys/fs/cgroup/cgroup.subtree_control    # add +pids here if missing
mkdir /sys/fs/cgroup/forkers
```

:white_check_mark: **Expect:** `forkers` contains `pids.max` and `pids.current`.

:warning: **Do not** write into `forkers/cgroup.subtree_control`. That would make `forkers` a non-leaf, and step 3's shell move would fail with `EBUSY`, as in [the OOM drill](06-oom-inside-a-wall.md).

### 2. Set the limit and read it back

```sh
echo 32 > /sys/fs/cgroup/forkers/pids.max
cat /sys/fs/cgroup/forkers/pids.max
```

:white_check_mark: **Expect:** `32`. Do not go on until it reads `32`.

### 3. Move a dedicated shell in, then fork a bounded number

In your *second* session, start a dedicated shell rather than moving the login shell out of its systemd session scope:

```sh
bash
echo $$ > /sys/fs/cgroup/forkers/cgroup.procs
cat /proc/self/cgroup
for i in $(seq 1 64); do sleep 300 & done
```

:white_check_mark: **Expect:**

- `/proc/self/cgroup` shows `0::/forkers`.
- Partway through the loop, the shell prints `fork: retry: Resource temporarily unavailable`. That is `EAGAIN`.

### 4. Read the counters

```sh
cat /sys/fs/cgroup/forkers/pids.current /sys/fs/cgroup/forkers/pids.max
cat /sys/fs/cgroup/forkers/pids.events    # the `max` counter
cat /sys/fs/cgroup/forkers/cgroup.procs | wc -l
```

:white_check_mark: **Expect:** `pids.current` is pinned at `32`, and the `max` counter in `pids.events` has gone up once per refused fork.

### 5. Run the unbounded fork bomb

Still inside the cgroup:

```sh
:(){ :|:& };:
```

:white_check_mark: **Expect:** it fails to take the machine down. Re-read the counters from step 4: `pids.current` stays at `32` and `max` keeps climbing.

### 6. Check the rest of the guest still forks

From the *first* session, which is outside the cgroup:

```sh
ls
ps aux | wc -l
```

:white_check_mark: **Expect:** both work normally. The first session is unaffected throughout.

### 7. Kill everything in the cgroup at once

```sh
cat /sys/fs/cgroup/forkers/cgroup.procs | xargs -r kill -9
```

Or, if the kernel provides `cgroup.kill`, write `1` to it:

```sh
echo 1 > /sys/fs/cgroup/forkers/cgroup.kill
```

:white_check_mark: **Expect:** every process in the cgroup dies, and `pids.current` drops to `0`.

**Why:** `cgroup.kill` kills every process in the subtree. It is the tidiest way out, and it's exactly the primitive a runtime uses to stop a container that won't stop itself.

## Takeaway

> `pids.max` is a containment limit, not a performance one. It doesn't make anything faster. It makes one workload unable to deny service to the rest of the box.

## Write down

- [ ] The errno and the counter that proved the limit held.
- [ ] One sentence on why `pids.max` is a *containment* limit rather than a performance one.

## Clean up

Confirm `pids.current` is `0`, then:

```sh
rmdir /sys/fs/cgroup/forkers
pgrep -c sleep
```

`pgrep -c sleep` must be zero before you move on. Strays here will confuse [the network module](09-link-address-route.md). Keep the guest up.
