<a id="fifteen-thirty-six-will-not-link-a-scheduler"></a>
# The OOM you were promised, produced on purpose — then 2560MB

!!! abstract "At a glance"
    **You will learn:** [`forge` at its standing 1536MB](../../strands/build-mechanics.md#forge) can't link `cmd/kube-scheduler`. The failure is an OOM kill during the **link step**, the Go toolchain reports it only as `signal: killed`, and raising the guest to 2560MB fixes it. This is [one of only two moments in the curriculum where the lab's own hardware changes](../../strands/build-mechanics.md#p5-split), and it's a step, not a footnote.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up and **idle** from [lab 6](06-three-rejections-three-plugins.md). The change is to [`forge`](../../strands/lab-topologies.md#build-guest), which is never part of a topology, so the cluster isn't touched.

    **Keep it running:** `forge` stays at **2560MB** until [lab 33](33-forge-back-down-and-workhorse-up.md). Keep the Go build cache.

## Why this matters

Every remaining module in the build half compiles something. An unexplained kill in the middle of a build is a bad first lesson about a scheduler, so you produce it here on purpose, read the evidence, and fix it. The revert is just as much a step, and it has a name: [lab 33](33-forge-back-down-and-workhorse-up.md).

## Setup

### 1. Record the "before" number

```sh
ssh zain@10.10.10.125
free -m
cd ~/src/kubernetes
```

:white_check_mark: **Expect:** about 1.5 GB total in `free -m`. Write it down; it's the "before" number.

## Steps

### 1. Produce the failure

Build the scheduler cold and watch memory while it runs. Use two sessions:

```sh
# session 1
cd ~/src/kubernetes && time go build -o /tmp/kube-scheduler ./cmd/kube-scheduler
```

```sh
# session 2
while :; do free -m | awk '/Mem:/{print strftime("%T"), $3, $7}'; sleep 2; done
```

:white_check_mark: **Expect:** the build fails after a long compile with `…/link: signal: killed` and nothing else. In session 2, `used` climbs and `available` falls toward zero just before it dies.

### 2. Read the kernel's evidence

The toolchain's message is useless on its own. The kernel says what happened:

```sh
sudo dmesg -T | grep -iE 'killed process|out of memory' | tail -5
sudo journalctl -k --since '-5 min' | grep -i 'oom' | tail
```

:white_check_mark: **Expect:** an `Out of memory: Killed process … (link)` line. The kernel killed `link`, not `go`.

**Why:** `go build` is a driver. It runs the compiler and the linker as child processes, and the OOM killer picks the biggest one.

:warning: **If `dmesg` says `Operation not permitted`,** you left off `sudo`. Debian restricts the kernel log to root.

### 3. Confirm it's the link, not the compile

Re-run the build. The compiled packages are cached now, so it goes almost straight to linking:

```sh
go build -o /tmp/kube-scheduler ./cmd/kube-scheduler
```

:white_check_mark: **Expect:** it dies again, much faster than step 1.

**Why:** the peak is one process, at the end.

### 4. Try the two levers that don't work

[The strand measured both](../../strands/build-mechanics.md#measurements). Reproduce at least one yourself rather than taking it on trust:

```sh
go build -p 1 -o /tmp/kube-scheduler ./cmd/kube-scheduler
GOGC=50 go build -o /tmp/kube-scheduler ./cmd/kube-scheduler
```

:white_check_mark: **Expect:**

- `-p 1` changes nothing. The link is a single process, so parallelism was never the variable.
- `GOGC=50` shaves a little, not enough. If you try `GOGC=25`, expect it to be *worse*. That counter-intuitive result is worth reproducing once.

### 5. Resize the guest

This runs on the Proxmox host, not on `forge` and not on macOS. [`ssh hopper` is mandatory for the same reason it is for a provision](../../strands/lab-topologies.md#provision).

```sh
ssh hopper
qm list | grep -i forge          # note the VMID
qm shutdown <forge-vmid> && sleep 20 && qm status <forge-vmid>
qm set <forge-vmid> --memory 2560
qm start <forge-vmid>
```

:white_check_mark: **Expect:** `qm status` prints `status: stopped` before the `set`, and the guest starts again.

**Why:** a memory change on a stopped guest needs no hotplug configuration and leaves no doubt about whether ballooning applied it. That's why this is a shutdown and a start, not a live edit.

### 6. Verify and re-link

```sh
ssh zain@10.10.10.125 'free -m; cd ~/src/kubernetes && time go build -o /tmp/kube-scheduler ./cmd/kube-scheduler && ls -lh /tmp/kube-scheduler'
```

Run the `free -m` loop from step 1 in a second session while it builds.

:white_check_mark: **Expect:**

- About 2.5 GB total, a clean link, and a peak `used` near the figure [the strand records for a warm link with DWARF kept](../../strands/build-mechanics.md#measurements).
- A large binary, over a hundred megabytes with debug information in it.

:warning: **Don't adopt `-ldflags="-s -w"` for this phase.** It would cut both the binary and the link peak substantially, and it's worth measuring once. But [module 5.3](12-one-pod-through-schedule-one.md) wants symbols.

### 7. Record the disk baseline

Disk is tighter than RAM on this phase. The k/k build cache and module cache grow fast:

```sh
df -h /
du -sh ~/.cache/go-build ~/go/pkg/mod
```

:white_check_mark: **Expect:** three numbers. Write them down so [lab 33](33-forge-back-down-and-workhorse-up.md) has a baseline to compare against.

## Takeaway

> A big Go link is one process with one memory peak. Only more RAM, or less to link, moves it.

## Write down

- [ ] The kernel's OOM line.
- [ ] The peak `used` on the successful link, and the binary size.
- [ ] One sentence on what a linker needs that memory for.
- [ ] The revert, as a named task: `forge` goes back to 1536MB at [lab 33](33-forge-back-down-and-workhorse-up.md), before `workhorse` comes up. If it doesn't, the ceiling arithmetic in that lab fails by exactly 1024MB.

## Clean up

```sh
rm /tmp/kube-scheduler
```

Keep the build cache; the next labs benefit from it. The topology stays, and **`forge` stays at 2560MB** until lab 33. The rest of the build half assumes that state.

??? info "Resource notes: the phase's hardware change"
    With `forge` at 2560MB and `pair` at 5.0GB, the standing cost is **7.5GB against the [9.5GB ceiling](../../strands/lab-topologies.md#ceiling)**: 2.0GB of margin. That's the shape of every lab from here to [32](32-the-lease-changes-hands.md).

    It's also why [the split exists](../../strands/build-mechanics.md#p5-split). `workhorse` at 7.0GB plus a 2560MB `forge` would be 9.5GB with **no** margin, so nothing in this phase compiles while `workhorse` is up.
