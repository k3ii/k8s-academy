<a id="drop-a-capability"></a>
# Drop one capability, lose one syscall

!!! abstract "At a glance"
    **You will learn:** dropping `CAP_NET_RAW` makes `ping` fail while TCP keeps working. You can read the change straight out of `/proc/<pid>/status` as a bitmask, before and after.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root. Read [Module 0.5's reading question](../../phases/00-linux-primitives.md#m0-5) on the permitted, effective and bounding sets first. Step 4 asks which set a container's `drop: ALL` / `add: NET_BIND_SERVICE` changes, and you can't guess the answer from the command.

## Why this matters

"Root" is not one power. It is a bundle of about forty capabilities, and each one gates a few specific syscalls. Here you remove one and watch exactly one thing break. This is what `--cap-drop` on a container and `securityContext.capabilities.drop` in a Pod do. The next lab shows a second, independent gate: seccomp.

## Setup

Modern `ping` has a way round the capability you're about to drop. If `net.ipv4.ping_group_range` allows your group, `ping` falls back to an ICMP *datagram* socket, which needs no `CAP_NET_RAW`. systemd sets that range wide open by default, so record it and close it for this lab:

```sh
sysctl net.ipv4.ping_group_range            # note this value; Clean up restores it
sysctl -w net.ipv4.ping_group_range="1 0"   # empty range: raw sockets only
```

:white_check_mark: **Expect:** the first command prints something like `0	2147483647`. After the second, it reads `1	0`.

## Steps

### 1. Ping as full root and decode your capabilities

```sh
ping -c1 10.10.10.1
grep ^Cap /proc/self/status
capsh --decode=00000000a80425fb    # repeat with each hex value you see
```

:white_check_mark: **Expect:** `ping` works. There are five `Cap` lines, and `capsh --decode` turns each hex mask into a list of capability names.

### 2. Drop `CAP_NET_RAW` and ping again

```sh
capsh --drop=cap_net_raw -- -c 'ping -c1 -W1 10.10.10.1'; echo "exit=$?"
```

:white_check_mark: **Expect:** `ping` fails with `socket: Operation not permitted` and a non-zero exit.

**Why:** with the datagram fallback closed in Setup, `ping` needs a raw socket. `CAP_NET_RAW` gates only `SOCK_RAW` and packet sockets.

:warning: **If `ping` still works**, check that `sysctl net.ipv4.ping_group_range` reads `1 0`. Otherwise `ping` quietly used a datagram socket instead.

### 3. Prove TCP still works

```sh
capsh --drop=cap_net_raw -- -c 'curl -sI http://10.10.10.1 || nc -zv 10.10.10.1 22'
```

:white_check_mark: **Expect:** the TCP connection succeeds. Ordinary sockets don't need `CAP_NET_RAW`.

### 4. Compare the sets inside and outside

```sh
grep ^Cap /proc/self/status
capsh --drop=cap_net_raw -- -c 'grep ^Cap /proc/self/status'
```

Find which of `CapInh`, `CapPrm`, `CapEff`, `CapBnd` and `CapAmb` changed, and which one `--drop` actually changes.

:white_check_mark: **Expect:** `CapBnd` loses the bit, and `CapEff` and `CapPrm` follow.

### 5. Try to get it back

Inside the dropped shell, try to regain `CAP_NET_RAW`.

:white_check_mark: **Expect:** you can't. Use the reading to explain why: a capability removed from the bounding set is gone for the lifetime of the process tree.

### 6. Check how `ping` gets its privilege

```sh
getcap $(which ping); ls -l $(which ping)
```

This tells you whether step 2 failed because of *your* capabilities or the binary's.

:white_check_mark: **Expect:** `getcap` shows any file capability, such as `cap_net_raw+ep`. An `s` in the `ls -l` mode means `ping` is `setuid`.

**Why:** even with `cap_net_raw+ep` on the file, the drop still wins. A file capability can't exceed the bounding set. That's what makes `--cap-drop` on a container meaningful, even for setuid binaries inside the image.

## Takeaway

> The bounding set is the ceiling. Once a capability leaves it, nothing in that process tree can get it back.

In short: *bounding caps the ceiling*.

## Write down

Write your claim down *before* you verify it. [The checklist](../../phases/00-linux-primitives.md#checklist) wants it as a claim you could prove wrong.

- [ ] The capability, the syscall it gated, and the exact error.
- [ ] Which `Cap*` line `--drop` changes, and which ones follow from it.
- [ ] The four-word summary: *bounding caps the ceiling*.

??? question "Check yourself"
    A container image ships `ping` with `cap_net_raw+ep`, and the container runs with `--cap-drop NET_RAW`. Does `ping` work?

    ??? success "Answer"
        No. The file capability can't raise the process above its bounding set, and `NET_RAW` was removed from it.

## Clean up

`capsh` changes only the process it starts, so there's nothing to undo there. Restore the ping range you recorded in Setup:

```sh
sysctl -w net.ipv4.ping_group_range="0 2147483647"   # or whatever Setup printed
```

Keep the guest up for the next lab.
