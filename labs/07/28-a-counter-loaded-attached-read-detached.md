<a id="a-counter-loaded-attached-read-detached"></a>
# Build artifact 2: compile, load, attach, read the map, detach — and prove each of the five happened

!!! abstract "At a glance"
    **You will build:** `build/07-ebpf-academy/`, an eBPF program you compile, load, attach to a tc hook, read a map from, and detach, driven from a Go binary that uses `cilium/ebpf`. The five verbs are the artifact. The program itself counts packets and is deliberately dull.

    **Before you start:** [lab 2](02-the-kernel-both-sides-must-share.md), whose result this lab spends. Nothing below is safe unless [`forge`](../../strands/lab-topologies.md#build-guest) and the nodes run the same kernel. Everything here happens on `forge`, in a network namespace with no Kubernetes in it. [`pair`](../../strands/lab-topologies.md#pair) stays up and idle.

    **Keep it running:** `build/07-ebpf-academy/` and both programs. [Lab 29](29-a-mismatched-btf-and-the-two-ways-it-fails.md) breaks them on purpose and [lab 30](30-a-drop-decided-by-a-map-entry.md) extends `counter.c` into a drop.

## Why this matters

[The strand lists both P7 artifacts as "none — on-node only"](../../strands/build-mechanics.md#artifact-table), so there is no out-of-cluster fast loop. What replaces stage 1 is the same answer as [lab 7](07-what-replaces-stage-1.md), one layer down: **a veth pair in a netns on a kernel-matched host**. There, `go generate` and a rerun is a two-second cycle, and a failed verifier costs you only a log to read. That loop is legitimate for one reason, `forge` runs the nodes' kernel, which is why the lockstep check is a precondition and not a footnote.

The harness can't reach three things: **another program already on the same hook** (the CNI's, then Cilium's), **real pod traffic through a real pod's veth**, and **the lifetime question**, what happens to your program when the process that loaded it goes away. The third is testable here (step 4). The first two belong to [lab 30](30-a-drop-decided-by-a-map-entry.md) and [lab 31](31-kube-proxy-replaced-by-map-lookups.md).

## Setup

### 1. Check the lockstep

```sh
ssh zain@10.10.10.125 uname -r; ssh zain@10.10.10.131 uname -r
ssh zain@10.10.10.125 'sudo sha256sum /sys/kernel/btf/vmlinux'; ssh zain@10.10.10.131 'sudo sha256sum /sys/kernel/btf/vmlinux'
```

:white_check_mark: **Expect:** two equal release strings and two equal digests. If not, stop and re-read [lab 2](02-the-kernel-both-sides-must-share.md).

### 2. Install the toolchain and generate `vmlinux.h`

On `forge`:

```sh
sudo apt-get install -y clang llvm libbpf-dev linux-headers-$(uname -r) bpftool
go install github.com/cilium/ebpf/cmd/bpf2go@latest
mkdir -p ~/src/k8s-academy/build/07-ebpf-academy/bpf && cd $_
sudo bpftool btf dump file /sys/kernel/btf/vmlinux format c > vmlinux.h
wc -l vmlinux.h && grep -c 'struct sock {' vmlinux.h
```

:white_check_mark: **Expect:** a header of a few hundred thousand lines, and `1` for `struct sock {`.

**Why:** that header is your kernel's type layout written out as C. **It is a build input, and it came from the machine you are building for.** That's the whole content of the lockstep rule, seen as a file.

## Build

```
build/07-ebpf-academy/
  bpf/vmlinux.h            generated above; never hand-edited, never committed as authoritative
  bpf/counter.c            SEC("tc")   packet/byte counter, per-CPU map
  bpf/connect.c            SEC("fexit/tcp_v4_connect")   one CO-RE field read
  gen.go                   //go:generate bpf2go -cc clang -target bpfel counter bpf/counter.c
                           //go:generate bpf2go -cc clang -target bpfel connect bpf/connect.c
  cmd/counter/main.go      load → attach → poll → detach, and the two attach modes
  internal/harness/netns.sh   the veth pair and namespace this runs against
```

`bpf2go` writes `counter_bpfel.go`/`.o` and `connect_bpfel.go`/`.o` next to `gen.go`. The Go binary embeds the `.o`, so **rebuild the binary after every `go generate`**.

Six requirements:

1. **The tc program returns `TC_ACT_OK` and never drops.** A counter that changes the datapath isn't a counter. [Lab 30](30-a-drop-decided-by-a-map-entry.md) is where dropping becomes the point.
2. **The map is `BPF_MAP_TYPE_PERCPU_ARRAY`**, one key, a `{packets, bytes}` value, and userspace must **sum across CPUs**. A plain `ARRAY` with `value++` in a program that runs on every CPU at once loses updates, silently, under exactly the load you care about. Write the per-CPU version, and note what the shared version would have cost.
3. **`connect.c` exists because `counter.c` can't exercise CO-RE.** `struct __sk_buff` is stable UAPI: a tc program reading `skb->len` needs no BTF and would load happily against the wrong kernel. So the artifact carries one program that reads a real kernel struct: `BPF_CORE_READ(sk, __sk_common.skc_dport)` from `struct sock`, in an `fexit` hook on `tcp_v4_connect`. **An artifact whose gate is kernel lockstep must contain at least one relocation the lockstep protects.** This is the program [lab 29](29-a-mismatched-btf-and-the-two-ways-it-fails.md) breaks.
4. **Attach to a veth inside a netns.** The classic way is a `clsact` qdisc plus a `cls_bpf` filter in direct-action mode. `cilium/ebpf/link` has no API for that, so do it from Go with `github.com/vishvananda/netlink` (`QdiscAdd` a `clsact`, then `FilterAdd` a `BpfFilter` with `DirectAction: true`). Don't shell out to `tc`: it works, and teaches you nothing about the lifetime in requirement 6.
5. **Read the map while the program is attached**, on a timer, and print a running total.
6. **Implement attach and detach twice:** once as the classic netlink `clsact` filter (`-attach=netlink`), and once with `link.AttachTCX` from `cilium/ebpf/link` (`-attach=tcx`, kernel 6.6 or later). Then compare what survives your process.

**Why `fexit` and not `fentry`:** `tcp_v4_connect` sets the socket's destination port partway through. At function entry, `skc_dport` on a fresh socket is still `0`. At exit, it holds the port you connected to.

## Steps

### 1. Build the harness and turn on run statistics

```sh
sudo ip netns add ebpflab
sudo ip link add veth0 type veth peer name veth1
sudo ip link set veth1 netns ebpflab
sudo ip addr add 10.99.0.1/24 dev veth0 && sudo ip link set veth0 up
sudo ip netns exec ebpflab ip addr add 10.99.0.2/24 dev veth1
sudo ip netns exec ebpflab ip link set veth1 up
sudo sysctl -w kernel.bpf_stats_enabled=1
```

:white_check_mark: **Expect:** `ping -c1 10.99.0.2` answers, and the sysctl prints `kernel.bpf_stats_enabled = 1`.

**Why stats first:** `run_cnt` only counts while stats are on. Turned on after the traffic, it would read zero and couldn't check your map.

### 2. Load, attach and count

```sh
cd ~/src/k8s-academy/build/07-ebpf-academy && go generate ./... && go build -o counter ./cmd/counter
sudo ./counter -iface veth0 &
ping -c 20 -i 0.2 10.99.0.2
```

:white_check_mark: **Expect:** the counter prints a running total that climbs while the ping runs.

:warning: **If `go build ./...` seemed to work but there's no `counter` binary:** with several packages, `go build` compiles and discards. Use `-o counter ./cmd/counter`.

### 3. Verify from outside

From a second session, without touching your program's output:

```sh
sudo bpftool prog show | grep -A3 -i 'sched_cls\|tracing'
sudo bpftool map dump name counter_map
sudo bpftool net show dev veth0
sudo tc filter show dev veth0 ingress
sudo tc qdisc show dev veth0
```

:white_check_mark: **Expect:**

- The map total is **twice** the ping count if you attached at both ingress and egress, and equal to it if you attached at one (plus a few ARP packets).
- `run_cnt` from `bpftool` agrees with your own map within a few packets: two independent counts of the same thing, which is the only reason to enable `bpf_stats`.
- The byte figure is larger than 20 × 64. Say why, from the hook's position relative to the L2 header.

### 4. Make the verifier reject you twice

[The verifier is the gate](../../strands/build-mechanics.md#gates): objective, free, and not a harness you wrote. A gate nobody has watched fail isn't evidence. Break `counter.c` twice, rebuild and load each time:

```sh
# (a) direct packet access with no bounds check: read *(u8 *)(long)skb->data without
#     comparing against skb->data_end, rebuild, load.
# (b) a loop whose bound the verifier cannot prove: for (i = 0; i < n; i++) with n from the packet.
```

:white_check_mark: **Expect:** two load failures, each with a verifier log. Copy **the exact phrase** each one produced, then revert both breaks.

Then answer from `architecture.rst` and `progtypes.rst` ([item 29](../../strands/source-reading.md#area-5-networking)): why is each of the two a *safety* requirement rather than a style rule, and what does it cost you in expressiveness? Note where tail calls and `bpf_loop` buy some of it back.

### 5. Test the lifetime with `kill -9`

```sh
sudo ./counter -iface veth0 -attach=netlink & sleep 2; sudo pkill -9 -x counter
sudo tc filter show dev veth0 ingress ; sudo bpftool net show dev veth0 ; sudo bpftool prog show | tail -5
sudo ./counter -iface veth0 -attach=tcx & sleep 2; sudo pkill -9 -x counter
sudo bpftool net show dev veth0 ; sudo bpftool prog show | tail -5
```

`sudo kill %1` doesn't work here: `%1` is a shell job spec, and `sudo` runs `/bin/kill`, which can't read it. `pkill -x counter` hits the program itself.

:white_check_mark: **Expect:** a clean split.

- The **netlink filter survives `kill -9`**. The program stays loaded and attached, still counting, and nothing left running can remove it. `tc filter show` lists it.
- The **TCX link goes away with the file descriptor**. After the second kill, `bpftool net show` has no `tcx/ingress` entry. (`tc filter show` never lists TCX programs, which is why you read `bpftool net show`.)

**Why:** this is [lab 9's leak](09-an-ipam-that-does-not-leak.md) in another subsystem, with the same shape: state owned by a process, versus state owned by a kernel object with a refcount. "Clean up on exit" isn't a design, and `kill -9` is the test that says so.

## Takeaway

> An eBPF program's lifetime belongs to whatever holds the reference: a netlink filter outlives your process, a TCX link dies with its file descriptor.

## Write down

- [ ] The five verbs, the command or call that performed each, and the outside evidence for each. Include the `uname -r` check that gated it: a load→attach→read→detach log with no kernel version isn't reproducible. This is [the checklist's](../../phases/07-networking.md#checklist) 7.5 item.
- [ ] Both verifier rejection phrases.
- [ ] The per-CPU sum, why it's a sum, and the two lifetimes from step 5.

## Clean up

Remove the program *and* prove it's gone, since step 5 just showed that staying is the default:

```sh
sudo tc filter del dev veth0 ingress 2>/dev/null; sudo tc qdisc del dev veth0 clsact 2>/dev/null
sudo bpftool prog show | grep -ci 'sched_cls'
sudo ip link del veth0 ; sudo ip netns del ebpflab
sudo sysctl -w kernel.bpf_stats_enabled=0
```

The `grep -ci` must print `0`. Keep `build/07-ebpf-academy/` and both programs. **The topology stays.**

??? info "Resource notes"
    [`forge` at 1536MB](../../strands/build-mechanics.md#forge) is enough, and **P7 asks for no resize**. `clang` on a small C file with `vmlinux.h` peaks well under [the 564 MiB the strand measured for a controller-runtime link](../../strands/build-mechanics.md#measurements), and the Go binary is smaller still. What this phase needs from `forge` is the kernel, not the RAM. `pair` is untouched at 5.0GB; keep it idle rather than destroying it, because [lab 30](30-a-drop-decided-by-a-map-entry.md) needs a real pod veth.
