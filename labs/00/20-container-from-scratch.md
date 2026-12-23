<a id="container-from-scratch"></a>
# A container with no container runtime

!!! abstract "At a glance"
    **You will build:** one shell script that starts an isolated process, and a static Go binary for it to run. No Docker, no `runc`, no `podman`, no `nerdctl`. Only the primitives from labs 1 to 19.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root. [`forge`](../../strands/lab-topologies.md#build-guest) is already running, and you need it once, in step 1. You use what you learned in every lab of this phase, most of all [lab 13](13-overlayfs-by-hand.md) and [lab 14](14-pivot-root-vs-chroot.md).

    **Keep it running:** [lab 21](21-docker-flags-to-primitives.md) points at a running container, so you'll start `contain.sh` again there.

## Why this matters

This is [the phase's capstone](../../phases/00-linux-primitives.md#capstone) and the first of its two gate conditions. Every lab so far showed one primitive on its own. Here you put them together in one script and prove, from outside, that each one is really in place. Once you've done this, a container runtime stops being a black box: it's a program that does these six things for you. [Lab 21](21-docker-flags-to-primitives.md) then maps every container flag to a line of your script.

## Build

This is **not** one of [the eleven build-track artifacts](../../strands/build-mechanics.md#artifact-table), and nothing in `build-mechanics` applies to it. There's no module path, no version stamp and no ship step. It sits in `build/` only because it is code: a shell script plus five lines of Go.

The workload is trivial on purpose. The lesson is the isolation, not the program.

```
build/00-scratch/
  hello.go       package main; print the hostname, the PID, and sleep
  contain.sh     the script below, and it is the actual artifact
  rootfs/        busybox-static + the compiled hello, and nothing else
```

`build/00-scratch/` lives on `bare`. Start `rootfs/` as a copy of the busybox root you built in [lab 14](14-pivot-root-vs-chroot.md), so the original stays untouched:

```sh
mkdir -p build/00-scratch
cp -a /root/rootfs build/00-scratch/rootfs
rm -f build/00-scratch/rootfs/escape     # lab 14's escape program doesn't belong in a container
```

### 1. Build a static `hello` on `forge`

```sh
CGO_ENABLED=0 go build -o hello ./hello.go
file hello
ldd hello
```

Copy `hello` to `build/00-scratch/rootfs/hello` on `bare`, for example with `scp`.

:white_check_mark: **Expect:** `file` says the binary is statically linked, and `ldd` says it is not a dynamic executable.

**Why:** **it must be static**, and not for portability. `rootfs/` has no `ld.so` and no libc, so a dynamically linked binary can't start after [`pivot_root`](14-pivot-root-vs-chroot.md).

### 2. Write `contain.sh`

The script must do the six things below, in an order you can defend. It must print what it did at each step.

1. **Create the namespaces together.** Mount, PID, network, UTS and IPC, using `unshare`'s flags. Add user for the harder version. You must be able to say what each one does, using [the seven-namespaces table](01-uts-namespace.md) you've been filling in.
2. **Create the cgroup.** Set `memory.max` before the workload starts, and write the child's PID into `cgroup.procs`. [Lab 6](06-oom-inside-a-wall.md) is the mechanism.
3. **Wire the network.** A veth pair with one end in the container's netns and the other in a bridge, plus an address, a default route and `MASQUERADE`. [Labs 9 to 11](09-link-address-route.md) are the recipe.
4. **Assemble the root.** An overlay with `rootfs/` as `lower`. Then `mount --make-rprivate /`, a bind mount of the merged dir onto itself, `pivot_root`, and `umount -l` on the old root. See [labs 13](13-overlayfs-by-hand.md) and [14](14-pivot-root-vs-chroot.md).
5. **Drop capabilities** to a set you choose. Not `ALL` dropped, and not left alone. Justify each one you keep. See [lab 17](17-drop-a-capability.md).
6. **Exec the workload** as PID 1, and handle its exit. Remember that [PID 1 doesn't receive signals it has no handler for](04-kill-pid-1.md).

The script must also clean up after itself, and writing that cleanup is part of the exercise. See Clean up, below.

:white_check_mark: **Expect:** running `contain.sh` prints one line per step, and `hello` prints the container's hostname and its PID.

:warning: **If the workload exits immediately,** the static binary probably isn't actually static. Check step 1 again.

## Verify from outside

**This is the assessed part.** Run each check from the host. First set three variables from what `contain.sh` printed: the workload's PID as the host sees it, the container's address and the cgroup name.

```sh
PID=12345 IP=10.20.0.2 CG=scratch                  # use your own values
nsenter -t $PID -a hostname                        # UTS: the container's, not the host's
nsenter -t $PID -a ps aux                          # PID+mount: its own processes, not the host's
nsenter -t $PID -n ip -br addr                     # net: one veth, one address
ping -c2 $IP                                       # from the host, across the bridge
cat /proc/$PID/cgroup                              # 0::/$CG
cat /sys/fs/cgroup/$CG/memory.max
readlink /proc/$PID/root                           # the overlay, not /
grep ^Cap /proc/$PID/status                        # your hand-picked set, decoded
```

:white_check_mark: **Expect:** every axis checks out on its own, as the comments say. When one doesn't, the failure tells you which primitive is missing.

:warning: **If the network is up but unreachable,** `MASQUERADE` or `ip_forward` was removed by [lab 11's clean-up](11-masquerade-out.md). This and a non-static binary are the two things that most often go wrong first.

### OOM it from the host

Lower `memory.max` under the running workload, then read the counters in the same cgroup:

```sh
echo 1M > /sys/fs/cgroup/$CG/memory.max
grep oom_kill /sys/fs/cgroup/$CG/memory.events
```

:white_check_mark: **Expect:** the `oom_kill` count goes up. It's the same counter as [drill 0.C1](06-oom-inside-a-wall.md), now against something you built.

## Takeaway

> A container is a process that a script put into namespaces, a cgroup, a network, a new root and a smaller capability set. No runtime is needed.

## Write down

- [ ] Commit `contain.sh`, together with the step-by-step output it prints. That transcript is the artifact. [The gate](../../phases/00-linux-primitives.md#gate) asks that the container runs and passes the checks from outside, and the transcript is how you show it did.
- [ ] Which capabilities you kept, and why.
- [ ] The order of the six steps, and why it has to be that order.

??? question "Check yourself"
    Why must the cgroup be set up before the workload starts, not after?

    ??? success "Answer"
        Anything the workload allocates before it joins the cgroup isn't limited by `memory.max`. Setting the limit first means the wall is in place from the workload's first instruction.

## Clean up

The script's cleanup must:

- kill the workload
- `ip netns del`
- `ip link del` the bridge
- delete the `MASQUERADE` rule
- `umount` the overlay
- `rmdir` the cgroup

Check that it worked:

```sh
ip -br link
iptables -t nat -L -n
findmnt | grep overlay
ls /sys/fs/cgroup
```

**Leave the guest up.** [Lab 21](21-docker-flags-to-primitives.md) needs a running container to point at, so run `contain.sh` again when you get there.
