<a id="namespaces-are-inodes"></a>
# A namespace is a file you can point at

!!! abstract "At a glance"
    **You will learn:** a namespace is an inode under `/proc/<pid>/ns/`. Two processes share a namespace when their inode numbers match.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up from [lab 1](01-uts-namespace.md), and you are root (`sudo -i`).

## Why this matters

People say two containers are "in the same namespace" as if it were a vague idea. It isn't. It's a number you can compare. Joining a namespace means opening a file and calling `setns()` on it, and that's all `nsenter` does. Once you've seen this, pod networking (several containers sharing one network namespace) stops being magic.

## Steps

### 1. Read your own namespace IDs

```sh
readlink /proc/self/ns/*
```

Write down the seven inode numbers. Open a second SSH session and run the same command.

:white_check_mark: **Expect:** both sessions show the same numbers, because both shells are in the host's namespaces.

### 2. Start a process in a new network namespace

```sh
unshare --net --fork sleep 3600 &
PID=$(pgrep -n sleep)
readlink /proc/self/ns/net /proc/$PID/ns/net
```

:white_check_mark: **Expect:** the two `net` inodes differ. If you run `readlink` on any other namespace type for `$PID`, it matches yours.

**Why:** `unshare --net` creates a new namespace for one axis only, the network. The `sleep` still shares your PID, mount and UTS namespaces, so it shows up in `ps` and has your hostname.

### 3. Join it, then leave it

```sh
nsenter -t $PID -n ip -br addr    # inside the new namespace
nsenter -t 1    -n ip -br addr    # back in the host's namespace
lsns -t net
```

:white_check_mark: **Expect:**

- Inside, there is only `lo`, and it is `DOWN`.
- From PID 1 you see the host's interfaces again.
- `lsns` lists the new namespace with one process in it.

`nsenter` opens the `/proc/<pid>/ns/net` file and passes it to `setns()`. That is all it does. Run `ls -l /proc/$PID/ns/net` and you'll see a symlink to a "magic" target. You can open it, but you can't `cat` it.

### 4. Make the namespace disappear

```sh
kill $PID
lsns -t net
```

:white_check_mark: **Expect:** the namespace is gone. Nothing references it any more, so it no longer exists.

## Takeaway

> A namespace lives as long as something references it: a process, or a bind mount of its `/proc/<pid>/ns/` file.

The bind-mount half is how `ip netns add` creates a namespace that outlives its processes. [Lab 9](09-link-address-route.md) depends on that.

## Write down

- [ ] Your seven host namespace inodes, and the one `net` inode that differed.
- [ ] The takeaway above, in your own words.

??? question "Check yourself"
    Two containers show the same inode for `/proc/<pid>/ns/net`. What does that tell you about them?

    ??? success "Answer"
        They share one network stack: the same interfaces, IPs and ports. This is how the containers in a Kubernetes pod share `localhost`.

## Clean up

Step 4 already killed `sleep`. Confirm that `lsns -t net` shows only the host's namespace. Keep the guest up for the next lab.

??? info "Background reading"
    [Module 0.1](../../phases/00-linux-primitives.md#m0-1) asks which namespace a process joins when it writes to `/proc/<pid>/ns/*`. `man 7 user_namespaces` covers UID/GID mapping.
