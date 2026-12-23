<a id="mount-propagation"></a>
# Predict whether a mount crosses the namespace boundary

!!! abstract "At a glance"
    **You will learn:** for a given propagation mode, predict before mounting whether a mount made inside a namespace appears on the host, and whether a mount made on the host appears inside. `private`, `rshared` and `rslave` give three different answers, and only one of them is symmetric.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root.

## Why this matters

A mount namespace doesn't have to be a wall. Propagation decides which mounts cross it, and in which direction. Get it wrong and nothing errors: the mount just lands where nobody is looking. Storage drivers in Kubernetes depend on getting this right.

## Setup

Make two directories to mount a `tmpfs` into, and count the `tmpfs` mounts so you can check clean-up later:

```sh
mkdir -p /mnt/inside /mnt/outside
findmnt | grep -c tmpfs
```

Keep a second SSH session open as the host observer for the whole lab. You'll read the mounts in both sessions at once.

## Steps

After each mount below, run this in **both** sessions:

```sh
findmnt -o TARGET,PROPAGATION
grep /mnt/inside /proc/self/mountinfo     # the shared:N / master:N tags
```

### 1. Record the host's default

In the host session:

```sh
findmnt -o TARGET,PROPAGATION /
```

:white_check_mark: **Expect:** one line showing the propagation of `/` on this guest. On a systemd guest it's `shared`. Write it down: Clean up puts it back.

:warning: **Between steps**, unmount everything you mounted, on the side you mounted it, so each mode starts clean:

```sh
umount /mnt/outside 2>/dev/null; umount /mnt/inside 2>/dev/null
```

### 2. Private

```sh
unshare --mount --propagation private --fork bash
mount -t tmpfs none /mnt/inside       # inside
```

Check both sessions. Then, from the host, mount on `/mnt/outside` and check inside:

```sh
mount -t tmpfs none /mnt/outside      # host
```

:white_check_mark: **Expect:** neither mount crosses. Inside's mount is invisible on the host, and the host's mount is invisible inside.

### 3. Slave

`exit` the namespace and repeat with `--propagation slave`:

```sh
unshare --mount --propagation slave --fork bash
```

Mount from the host and check inside. Then mount from inside and check the host.

:white_check_mark: **Expect:** host to namespace is **visible**. Namespace to host is invisible. Note which direction works.

### 4. Shared

`exit` and repeat with `--propagation shared`. If step 1 showed `/` as `private`, run `mount --make-rshared /` on the host first. A namespace can only share mounts with a host mount that is itself shared.

```sh
unshare --mount --propagation shared --fork bash
```

Mount from each side and check the other.

:white_check_mark: **Expect:** both directions are visible. This is the only symmetric mode.

### 5. Do it wrong on purpose

This is [the module's break](../../phases/00-linux-primitives.md#m0-4). Inside a `private` namespace, mount something you meant the host to see.

:white_check_mark: **Expect:** the host doesn't see it, and there is **no error anywhere**. The mount succeeds. It's just somewhere nobody else is looking.

### 6. Read the propagation of each mount

```sh
findmnt -o TARGET,PROPAGATION,FS-OPTIONS
```

:white_check_mark: **Expect:** the tags in `mountinfo`'s optional fields match what you saw:

- `shared:N` marks a peer group.
- `master:N` marks a slave of group N.
- A private mount has neither.

## Takeaway

| Mode | Host → namespace | Namespace → host |
|---|---|---|
| `private` | invisible | invisible |
| `slave` | **visible** | invisible |
| `shared` | visible | **visible** |

> Only `shared` lets a mount made inside a namespace reach the host, and getting it wrong fails silently.

[Phase 8's CSI node DaemonSet](../../phases/08-storage.md) sets `mountPropagation: Bidirectional`, which is `rshared`. A volume the driver mounts inside its own container must reach the host, so it can be bind-mounted into other pods. Get it wrong and the mount is invisible exactly where it's needed, with no error. That's step 5, in production.

## Write down

- [ ] The table above, from memory.
- [ ] The answer to [the checklist claim](../../phases/00-linux-primitives.md#checklist) on which mode makes an in-namespace mount visible on the host.

??? question "Check yourself"
    A CSI driver mounts a volume inside its container, the mount succeeds, but the pod that needs it sees an empty directory. What's the likely cause?

    ??? success "Answer"
        The driver's mount isn't propagating to the host. Its container needs `mountPropagation: Bidirectional` (`rshared`). With `private` or `slave`, the mount stays inside the driver's namespace and no error is raised.

## Clean up

`exit` each namespace. Then, from the host, unmount anything left on either directory. In `shared` mode a mount can be stacked more than once, so loop until none is left:

```sh
for d in /mnt/inside /mnt/outside; do
  while mountpoint -q "$d"; do umount "$d"; done
done
rmdir /mnt/inside /mnt/outside
findmnt | grep -c tmpfs
```

The count should be back to what you recorded in Setup.

If you ran `mount --make-rshared /` in step 4, put `/` back the way step 1 found it (`mount --make-rprivate /`). If step 1 showed `shared`, there's nothing to undo. Keep the guest up.
