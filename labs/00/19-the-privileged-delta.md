<a id="the-privileged-delta"></a>
# Find one operation that only the privileged version can do

!!! abstract "At a glance"
    **You will learn:** you can name a specific operation that succeeds with all capabilities and fails with `ALL` dropped. That one difference is a concrete definition of what `securityContext.privileged: true` hands an attacker.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root. You need the `pivot_root`'d rootfs from [lab 14](14-pivot-root-vs-chroot.md), and you should have done [lab 17](17-drop-a-capability.md).

## Why this matters

`privileged: true` sounds scary, but it's rarely explained. In this lab you enter your hand-made root twice, with different capability sets, and find the difference. Then you look at what `privileged` grants beyond capabilities. By the end it's a specific list, not a vague warning, and it feeds straight into [the capstone](20-container-from-scratch.md).

## Steps

### 1. Run four operations with capabilities intact

Enter your hand-made root with all capabilities. Confirm that at least one of these works:

```sh
mount -t proc proc /proc
ip link add dummy0 type dummy
mknod /dev/loop-test b 7 200
# and: write to /proc/sys/kernel/hostname
```

:white_check_mark: **Expect:** the operation you try succeeds. You are UID 0 with every capability.

### 2. Run the same four with `ALL` dropped

Enter the root again under `capsh --drop=all --` and run the same four. For example:

```sh
capsh --print                                  # current, bounding, ambient
capsh --drop=all -- -c 'ip link add dummy0 type dummy'; echo "exit=$?"
```

Record which fail and with what error.

:white_check_mark: **Expect:** every one of the four fails with `Operation not permitted`, even though you are still UID 0.

**Why:** **root is not a capability set.** UID 0 is only the default holder of one.

### 3. Name the capability behind each failure

| Operation | Capability |
|---|---|
| `mount -t proc` | `CAP_SYS_ADMIN` |
| `ip link add` | `CAP_NET_ADMIN` |
| `mknod` | `CAP_MKNOD` |
| write to `/proc/sys/kernel/hostname` | `CAP_SYS_ADMIN` |

Check one of them by dropping *only* that capability:

```sh
capsh --drop=cap_mknod -- -c 'mknod /tmp/x b 7 200'; echo "exit=$?"
```

:white_check_mark: **Expect:** the same operation fails, with only that one capability gone.

### 4. List what `privileged: true` grants beyond capabilities

Check each of these on the guest:

- Is `/sys` writable?
- Is the host's `/dev` present? Compare `ls -l /dev | wc -l` on the host with a container's handful.
- Are AppArmor and seccomp still applied?
- Does the container keep its own namespaces, or inherit the host's?

:white_check_mark: **Expect:** the privileged delta is not one flag but a bundle: all capabilities, plus the host's `/dev`, plus relaxed AppArmor/seccomp, plus write access to `/sys`.

**Why:** any one of those alone is an escape route. Together they are the same as being root on the node.

### 5. Find the operation that leads out

Find one privileged operation that leads *out* of the container, not just one that does more inside it. The classic one is mounting the host's root filesystem from `/dev/sda1`.

:warning: **Don't run it** against the guest's real root device unless you want to reprovision. Identify the command and the capability it needs, then stop.

:white_check_mark: **Expect:** you can write down the command and the capability, without having run it.

## Takeaway

> `privileged: true` is a bundle: every capability, the host's devices, relaxed AppArmor/seccomp and a writable `/sys`. Together they equal root on the node.

You'll re-derive the step 5 operation as an attacker in [Phase 10](../../phases/10-security.md). It's much more convincing once you've watched it fail.

## Write down

- [ ] The one-line definition [the checklist](../../phases/00-linux-primitives.md#checklist) asks for: what `privileged: true` grants, in terms of capabilities, device access, and which namespaces are *not* created.
- [ ] The four operations, their errors under `ALL` dropped, and the capability behind each.
- [ ] The escape operation from step 5 and the capability it needs.

## Clean up

```sh
ip link del dummy0       # if step 1 created it
rm -f /dev/loop-test /tmp/x
```

Exit any namespace you entered. Confirm that `ip -br link` on the host shows no `dummy0`. Keep the guest up for [the capstone](20-container-from-scratch.md).
