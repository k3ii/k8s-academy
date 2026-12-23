<a id="uts-namespace"></a>
# One flag, one thing hidden

!!! abstract "At a glance"
    **You will learn:** `unshare --uts` isolates the hostname (and the rarely used NIS domain name) and nothing else. You change the hostname inside, and the host's hostname stays the same.

    **Before you start:** have the answer to [Module 0.1's reading question](../../phases/00-linux-primitives.md#m0-1) on the seven namespace types in front of you. You need a fresh [`bare`](../../strands/lab-topologies.md#bare) guest (see Setup).

## Why this matters

A namespace flag is not a container. It is one axis of isolation, and there are seven of them. In this lab you cross exactly one, and you should be able to predict which line of the seven-type list it is. The rest of this phase builds on that: each lab adds one more axis until the capstone puts them together.

## Setup

### 1. Bring up `bare`

Follow [the five provision steps](../../strands/lab-topologies.md#provision), using `topology=bare`. Then connect:

```sh
ssh zain@10.10.10.192
```

### 2. Become root

Everything in this phase runs as root on the guest. Run `sudo -i` once at the start of each session, and stay there.

!!! warning
    Nothing in this phase is safe to leave running in a shell you forget about. That is what each lab's Clean up section is for.

## Steps

### 1. Note the hostname

```sh
hostname
```

:white_check_mark: **Expect:** the guest's hostname. Remember it.

### 2. Enter a new UTS namespace and rename it

```sh
unshare --uts --fork bash
hostname container-0
hostname
```

:white_check_mark: **Expect:** the second `hostname` prints `container-0`.

### 3. Check from the host side

In a *second* SSH session on the same guest (also as root), run:

```sh
hostname
```

:white_check_mark: **Expect:** the original hostname. It has not changed.

### 4. Compare the namespace IDs

Run these in both shells:

```sh
readlink /proc/self/ns/uts
hostname
```

:white_check_mark: **Expect:**

- `uts` reads as `uts:[4026532...]`, and the two numbers differ.
- The two hostnames differ.
- If you also read `/proc/self/ns/pid`, `net` and `mnt`, they are *identical* in both shells.

**Why:** that asymmetry is the whole lesson. You asked for one namespace, so you got one.

### 5. Check what you did not isolate

Still inside the `unshare` shell:

```sh
ps aux | head
ip addr
ls /
df -h
```

:white_check_mark: **Expect:** all of them show the host's processes, interfaces, files and disks. For each one, say out loud which flag would have isolated it.

### 6. Leave the namespace

```sh
exit
```

:white_check_mark: **Expect:** you are back in your root shell. The namespace has no processes left, so the kernel destroys it.

## Takeaway

> A namespace flag is not a container. It is one axis of isolation, and there are seven of them.

## Write down

- [ ] Start the seven-namespaces table [the module asks for](../../phases/00-linux-primitives.md#m0-1): one row per type, with one thing a process in that namespace cannot see or affect. Fill in the UTS row now.
- [ ] You'll complete the table over the next three labs. The capstone needs it.

??? question "Check yourself"
    Inside `unshare --uts`, `ps aux` lists every process on the host. Which flag would have hidden them?

    ??? success "Answer"
        `--pid` (plus a fresh `/proc`, which is the next lab). UTS covers only the hostname and domain name.

## Clean up

`exit` the `unshare` shell if you haven't. Keep the guest up: [the PID namespace](02-pid-namespace-and-proc.md) is next, and every lab in this phase runs on it.
