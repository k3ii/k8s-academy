<a id="the-kernel-both-sides-must-share"></a>
# The precondition: `forge` and the nodes must be running the same kernel, checked now and not in week four

!!! abstract "At a glance"
    **You will learn:** whether `uname -r` on [`forge`](../../strands/lab-topologies.md#build-guest) and on both nodes of [`pair`](../../strands/lab-topologies.md#pair) is the same string, **and** whether the BTF blob the compiler reads is byte-identical to the one the loader reads. It is a claim, not a check, because the interesting outcome is the one where it is false. [The strand](../../strands/build-mechanics.md#kernel-lockstep) says a mismatch is stop-and-fix.

    **Before you start:** nothing in this phase. This lab provisions `pair`.

    **Keep it running:** `pair`, for the rest of the phase. [The capstone](34-the-capstone-a-network-you-wrote-and-a-drop-you-can-point-at.md) releases it.

## Why this matters

The eBPF artifact is four weeks away at [lab 28](28-a-counter-loaded-attached-read-detached.md), and the repair for a kernel mismatch is a reprovision. Finding out now costs an hour. Finding out from a verifier rejection in module 7.5 costs the module. Finding out from a *silently wrong field offset* costs more, because the program loads and reports numbers that aren't the ones you asked for. That is why this runs second.

## Setup

### 1. Bring up `pair`

The [standard way](../../strands/lab-topologies.md#provision):

```sh
ssh hopper
cd factory && git pull
just tofu labs apply -var 'topology=pair'
just gate 130 && just gate 131
just play
```

:white_check_mark: **Expect:** both gates pass and `just play` finishes without failed tasks.

## Steps

### 1. Compare the release strings

```sh
for h in 10.10.10.125 10.10.10.130 10.10.10.131; do
  printf '%-15s ' $h
  ssh zain@$h 'uname -r'
done
```

:white_check_mark: **Expect:** three identical release strings.

### 2. Compare the BTF the compiler and loader will use

The stronger form, and the one that actually gates the artifact. The compiler and the loader must agree on the *contents* of the kernel's type information, not only on a version string:

```sh
for h in 10.10.10.125 10.10.10.130 10.10.10.131; do
  printf '%-15s ' $h
  ssh zain@$h 'sudo sha256sum /sys/kernel/btf/vmlinux' 2>&1
done
```

:white_check_mark: **Expect:** three identical digests.

:warning: **If `/sys/kernel/btf/vmlinux` is missing,** stop. That is harder than a version mismatch. A mismatch has a one-hour fix. A kernel built without `CONFIG_DEBUG_INFO_BTF` has no fix short of a different kernel, and every CO-RE claim in [module 7.5](../../phases/07-networking.md#m7-5) rests on that file.

### 3. Confirm the toolchain on `forge`

```sh
ssh zain@10.10.10.125 'clang --version | head -1; ls /sys/kernel/btf/vmlinux; bpftool version | head -1'
```

:white_check_mark: **Expect:** a `clang` version, the BTF path, and a `bpftool` version. These are the versions you will cite later.

### 4. Look at the object behind the hash (optional)

Run once, on `forge` and on `.131`, so the thing being compared is a concrete artifact and not only a hash:

```sh
bpftool btf dump file /sys/kernel/btf/vmlinux format c | wc -l
```

:white_check_mark: **Expect:** the same line count on both. This is slower, and confirms the same thing as step 2.

### 5. If the strings differ, fix it now

Take one of two fixes, **now**:

1. `forge` came from a different template, or took an unattended kernel upgrade the nodes didn't. Bring them level (`apt list --installed 'linux-image-*'` on each, then align and reboot), and pin, so an upgrade during the phase can't bring the mismatch back.
2. If they can't be brought level, `forge` is not the build host for artifact 2, and [lab 28](28-a-counter-loaded-attached-read-detached.md) compiles on the node itself. That is a real cost: it puts a toolchain on a lab node, which [the build-guest design](../../strands/build-mechanics.md#forge) exists to avoid. Record it as a fallback, not a preference.

:white_check_mark: **Expect:** after either fix, steps 1 and 2 show matching strings and digests (or, for fix 2, a note saying where artifact 2 will compile).

## Takeaway

> The compiler and the loader must read the same kernel types. A version string is the cheap check; the BTF digest is the real one.

## Write down

- [ ] The release string, the BTF digest and the `clang` version, in the phase notes. [Lab 28](28-a-counter-loaded-attached-read-detached.md) re-checks them in one line.
- [ ] The date. The claim is only true until something upgrades, and [lab 29](29-a-mismatched-btf-and-the-two-ways-it-fails.md) breaks it on purpose to show the other side.

## Clean up

Nothing was created. **The topology stays** for the rest of the phase.

??? info "Resource notes"
    `pair` is 5.0GB and `forge` is 1536MB, so the phase opens at **6.5GB against the [9.5GB ceiling](../../strands/lab-topologies.md#ceiling)**: 3.0GB of margin before anything is installed. [The index](README.md) tracks what that margin is spent on; P7 is the phase where three DaemonSets want it at once.

    **P7 needs no `forge` resize**, unlike [P5](../../strands/build-mechanics.md#p5-split). Both artifacts are small Go programs and one small object file. What this phase needs from `forge` is the kernel, not memory.
