<a id="the-privileged-delta"></a>
# Find one operation that only the privileged version can do

!!! abstract "At a glance"
    **You will learn:** you can name a specific operation that succeeds with all capabilities and fails with `ALL` dropped. That one difference is a concrete definition of what `securityContext.privileged: true` hands an attacker.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root. Do [lab 17](17-drop-a-capability.md) first.

## Why this matters

`privileged: true` sounds scary, but it's rarely explained. In this lab you run the same operations twice in a throwaway set of namespaces, once with every capability and once with none, and find the difference. Then you look at what `privileged` grants beyond capabilities. By the end it's a specific list, not a vague warning, and it feeds straight into [the capstone](20-container-from-scratch.md).

## Setup

Work in fresh mount, UTS and network namespaces, so nothing you do here touches the guest. You stay in the guest's own filesystem, because the tools this lab needs (`capsh`, `ip`) aren't in the busybox root from [lab 14](14-pivot-root-vs-chroot.md).

```sh
unshare --mount --uts --net --fork bash
mkdir -p /tmp/priv && cd /tmp/priv
```

## Steps

### 1. Run four operations with capabilities intact

```sh
mount -t proc proc /tmp/priv && umount /tmp/priv
ip link add dummy0 type dummy
mknod loop-test b 7 200
hostname scratch
```

:white_check_mark: **Expect:** all four succeed. You are UID 0 with every capability. The hostname changes only in this UTS namespace.

### 2. Run the same four with `ALL` dropped

```sh
capsh --print | grep -E '^(Current|Bounding)'
capsh --drop=all -- -c 'mount -t proc proc /tmp/priv'; echo "exit=$?"
capsh --drop=all -- -c 'ip link add dummy1 type dummy'; echo "exit=$?"
capsh --drop=all -- -c 'mknod loop-test2 b 7 201'; echo "exit=$?"
capsh --drop=all -- -c 'hostname dropped'; echo "exit=$?"
```

:white_check_mark: **Expect:** each one fails with `Operation not permitted` and a non-zero exit, even though you are still UID 0.

**Why:** **root is not a capability set.** UID 0 is only the default holder of one.

:warning: **If you try `echo x > /proc/sys/kernel/hostname` instead of `hostname`**, it may succeed with every capability dropped. That write is checked against the file's owner and mode (root, `0644`), not against a capability. The `hostname` command uses the `sethostname()` syscall, which does check `CAP_SYS_ADMIN`.

### 3. Name the capability behind each failure

| Operation | Capability |
|---|---|
| `mount -t proc` | `CAP_SYS_ADMIN` |
| `ip link add` | `CAP_NET_ADMIN` |
| `mknod` (block device) | `CAP_MKNOD` |
| `hostname` (`sethostname()`) | `CAP_SYS_ADMIN` |

Check one of them by dropping *only* that capability:

```sh
capsh --drop=cap_mknod -- -c 'mknod x b 7 200'; echo "exit=$?"
```

:white_check_mark: **Expect:** the same operation fails, with only that one capability gone.

### 4. List what `privileged: true` grants beyond capabilities

There's no container runtime on `bare`, so answer these from the [Kubernetes security context docs](https://kubernetes.io/docs/tasks/configure-pod-container/security-context/) and what you've built so far:

- Is `/sys` writable?
- Is the host's `/dev` present? Compare `ls /dev | wc -l` on the guest with the handful of entries a normal container gets.
- Are AppArmor and seccomp still applied?
- Does the container keep its own namespaces, or join the host's?

:white_check_mark: **Expect:** the privileged delta is not one flag but a bundle: all capabilities, plus the host's devices, plus no AppArmor or seccomp profile, plus a writable `/sys`. The container still gets its **own** namespaces. Joining the host's is a separate set of fields: `hostPID`, `hostNetwork` and `hostIPC`.

**Why:** any one of the bundle's parts is an escape route. Together they are the same as being root on the node, even without sharing a single host namespace.

### 5. Find the operation that leads out

Find one privileged operation that leads *out* of the container, not just one that does more inside it. The classic one is mounting the host's root filesystem from `/dev/sda1`.

:warning: **Don't run it** against the guest's real root device unless you want to reprovision. Identify the command and the capability it needs, then stop.

:white_check_mark: **Expect:** you can write down the command and the capability, without having run it.

## Takeaway

> `privileged: true` is a bundle: every capability, the host's devices, no AppArmor or seccomp, and a writable `/sys`. Sharing the host's namespaces is a separate choice. The bundle alone already equals root on the node.

You'll re-derive the step 5 operation as an attacker in [Phase 10](../../phases/10-security.md). It's much more convincing once you've watched it fail.

## Write down

- [ ] The one-line definition [the checklist](../../phases/00-linux-primitives.md#checklist) asks for: what `privileged: true` grants, in terms of capabilities, device access, and which namespaces are *not* created. (Trick question: `privileged` still creates all of them. Skipping them is `hostPID`, `hostNetwork` and `hostIPC`.)
- [ ] The four operations, their errors under `ALL` dropped, and the capability behind each.
- [ ] The escape operation from step 5 and the capability it needs.

## Clean up

Leave the namespaces. The dummy link and the hostname go with them:

```sh
exit
rm -rf /tmp/priv
ip -br link | grep dummy || echo "no dummy links"
```

Keep the guest up for [the capstone](20-container-from-scratch.md).
