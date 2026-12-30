<a id="a-mismatched-btf-and-the-two-ways-it-fails"></a>
# The borrowed drill: three ways a type-layout mismatch ends, two of which are fine and one of which lies to you

!!! abstract "At a glance"
    **You will learn:** what happens when an eBPF program is built against the wrong kernel's types. You break [lab 28's](28-a-counter-loaded-attached-read-detached.md) `connect.c` three ways and classify each as *loud at load*, *loud at attach* or *silent at read*, with evidence. Then you restore the lockstep.

    **Before you start:** [lab 28](28-a-counter-loaded-attached-read-detached.md), specifically requirement 3: `connect.c` exists because a tc program reading `struct __sk_buff` has no relocations to break. No topology: `forge` only. [`pair`](../../strands/lab-topologies.md#pair) stays up and idle for [lab 30](30-a-drop-decided-by-a-map-entry.md).

## Why this matters

This is [the drill this phase inherited](../../strands/chaos.md#borrowed-drills): *build against the wrong kernel's types*. The strand's version boots the build guest on a different kernel from the nodes. That costs a `linux-image` install and a reboot. Steps 2 to 4 produce **the same failure modes on one kernel**, by breaking the type layout where a different kernel would have broken it: the compiled `vmlinux.h`. The substitution is legitimate for the failures it reproduces, and not for one thing, named in step 5.

## Setup

### 1. Commit a known-good baseline

Step 5 restores `connect.c` with `git checkout`, so it must be committed first:

```sh
cd ~/src/k8s-academy && git add build/07-ebpf-academy && git commit -m "P7 artifact 2: baseline before the BTF drill"
```

:white_check_mark: **Expect:** a commit, or "nothing to commit" if lab 28's tree was already committed.

### 2. Record the correct port

```sh
cd ~/src/k8s-academy/build/07-ebpf-academy
cp bpf/vmlinux.h /tmp/vmlinux.h.good
go generate ./... && go build -o counter ./cmd/counter && sudo ./counter -prog connect &
curl -sS -m2 -o /dev/null http://10.10.10.130:6443 ; echo
sudo bpftool map dump name connect_map        # a plausible destination port, in network byte order
sudo pkill -x counter
```

:white_check_mark: **Expect:** 6443 in network byte order: raw bytes `19 2b`, or `11033` if `bpftool` prints the value as a little-endian number.

**Why now:** every step below is scored against this value. A drill whose baseline was taken after the break isn't a drill.

## Steps

### 1. Move the field, and watch the relocation do its job

Insert a padding member into `struct sock_common` in `bpf/vmlinux.h`, *before* `skc_dport`:

```sh
python3 - <<'PY'
p='bpf/vmlinux.h'; s=open(p).read()
s=s.replace("\t__be16 skc_dport;", "\t__u64 academy_injected_pad;\n\t__be16 skc_dport;",1)
open(p,'w').write(s)
PY
go generate ./... && go build -o counter ./cmd/counter
llvm-objdump -dr connect_bpfel.o | grep 'CO-RE'
sudo ./counter -prog connect & sleep 1
curl -sS -m2 -o /dev/null http://10.10.10.130:6443
sudo bpftool map dump name connect_map ; sudo pkill -x counter
```

:white_check_mark: **Expect:**

- A `CO-RE <byte_off> ... struct sock::__sk_common.skc_dport` line from `llvm-objdump`. CO-RE relocations live in `.BTF.ext`, not in the ELF relocation table, so they show only with `-d` and `-r` together.
- **The correct port anyway.** The program was compiled believing the field sits eight bytes later than it does, and it still read the right value.

**Why:** the relocation records the field **by name**, and the loader resolves it against `/sys/kernel/btf/vmlinux` at load time. This step exists so the next two aren't read as "a BTF mismatch breaks eBPF", which is the wrong lesson.

### 2. Take the field away

This is the case where the kernel genuinely changed: the program asks for a field the running kernel doesn't have. Rename it in the header *and* in the source, so it compiles:

```sh
sed -i 's/\t__be16 skc_dport;/\t__be16 skc_dport_v2;/' bpf/vmlinux.h
sed -i 's/__sk_common\.skc_dport)/__sk_common.skc_dport_v2)/' bpf/connect.c
go generate ./... 2>&1 | tail -3 && go build -o counter ./cmd/counter
sudo ./counter -prog connect 2>&1 | head -20
sudo bpftool prog load connect_bpfel.o /sys/fs/bpf/connect_test 2>&1 | grep -i 'CO-RE'
```

:white_check_mark: **Expect:** the program fails **before a single packet arrives**, at load time.

- `cilium/ebpf` reports `bad CO-RE relocation`. It found no `skc_dport_v2` in the kernel's BTF, poisoned the instruction, and the verifier rejected the poisoned instruction (`invalid func unknown#195896080` in the log).
- `bpftool` (libbpf) names the field and the type: `failed to resolve CO-RE relocation ... skc_dport_v2`.

:warning: **If `go generate` fails with `no member named 'skc_dport'`**, the second `sed` didn't match your source. Edit the `BPF_CORE_READ` in `connect.c` by hand to read `skc_dport_v2`.

### 3. Opt out of CO-RE and hard-code the offset

This is the case the strand calls *much worse*. Find the true offset first, then use a wrong one on purpose:

```sh
cp /tmp/vmlinux.h.good bpf/vmlinux.h
sudo apt-get install -y dwarves                                              # pahole
sudo pahole -C sock_common /sys/kernel/btf/vmlinux | grep -n 'skc_dport'   # the true offset
# in bpf/connect.c, replace the BPF_CORE_READ with:
#   bpf_probe_read_kernel(&dport, sizeof(dport), (void *)sk + <true offset + 4>);
go generate ./... && go build -o counter ./cmd/counter && sudo ./counter -prog connect & sleep 1
curl -sS -m2 -o /dev/null http://10.10.10.130:6443
sudo bpftool map dump name connect_map ; sudo pkill -x counter
```

:white_check_mark: **Expect:** it loads, verifies, attaches and runs cleanly, and reports a **wrong port**. Plausibly wrong, not obviously wrong: a small integer in a field that should hold a small integer. Nothing reports an error.

**Why:** the verifier can't help, because nothing unsafe happened. Reading two bytes from the middle of a struct you may read is legal. It's only *incorrect*, and correctness isn't the verifier's job.

### 4. Fill in the table

| Break | Where it surfaced | Loud or silent | What told you |
|---|---|---|---|
| 1 — field moved | | | |
| 2 — field renamed | | | |
| 3 — offset hard-coded, CO-RE bypassed | | | |

:white_check_mark: **Expect:** three filled rows, and one sentence stating the rule they imply.

**Why the gate is stop-and-fix:** that's [the kernel lockstep rule](../../strands/build-mechanics.md#kernel-lockstep). Two failure modes announce themselves. The third produces a metric, a policy decision or a drop verdict that is quietly wrong for as long as nobody checks it against a second source.

### 5. Restore the lockstep, and prove it from the node's side

```sh
cd ~/src/k8s-academy/build/07-ebpf-academy && git checkout bpf/connect.c
ssh zain@10.10.10.131 'sudo bpftool btf dump file /sys/kernel/btf/vmlinux format c' > /tmp/vmlinux.node.h
diff <(sed 's/[[:space:]]*$//' /tmp/vmlinux.node.h) <(sed 's/[[:space:]]*$//' /tmp/vmlinux.h.good) && echo 'layouts identical'
cp /tmp/vmlinux.node.h bpf/vmlinux.h
go generate ./... && go build -o counter ./cmd/counter && sudo ./counter -prog connect & sleep 1
curl -sS -m2 -o /dev/null http://10.10.10.130:6443 ; sudo bpftool map dump name connect_map ; sudo pkill -x counter
ssh zain@10.10.10.131 'sudo bpftool btf dump file /sys/kernel/btf/vmlinux format raw | grep -c tcp_v4_connect'
```

:white_check_mark: **Expect:** `layouts identical`, the correct port again, and a non-zero count for `tcp_v4_connect` in the node's BTF.

**Why:** generating the header **from the node you will load on** is the practice this drill argues for, and it costs one `ssh`. From here on, `bpf/vmlinux.h` is a build input with a provenance, and its provenance is a machine name.

**What steps 1 to 3 don't cover** is why the last command is there. An `fexit` (like an `fentry`) program attaches to a named kernel function. A real kernel change can remove, rename or inline that function. That fails at **attach** time, and no correct type layout prevents it. One kernel can't produce it, so it's the row a genuine second kernel adds to the table. To run the full version: `sudo apt-get install linux-image-<other>`, reboot `forge`, and re-run steps 1 and 2 and the `fexit` attach.

## Takeaway

> CO-RE turns a moved field into a non-event and a missing field into a load failure. Bypass it, and a wrong kernel gives you wrong numbers with no error at all.

## Write down

- [ ] The three-row table, plus the attach-time row a second kernel would add.
- [ ] The true `skc_dport` offset from `pahole`, and the wrong one you used.
- [ ] The exact error text from step 2, from both loaders.
- [ ] One sentence on why CO-RE makes step 1 a non-event, to re-read the next time somebody proposes pinning a kernel to protect an eBPF build.

## Clean up

```sh
git -C ~/src/k8s-academy status --short build/07-ebpf-academy
git -C ~/src/k8s-academy diff --stat build/07-ebpf-academy/bpf
sudo bpftool prog show | grep -ci tracing        # expect 0
```

The working tree must show only the `vmlinux.h` provenance change from step 5. If either `.c` file still carries a break, [lab 30](30-a-drop-decided-by-a-map-entry.md) inherits it, and its drop verdicts will be wrong in the silent way you just learned to fear. **No topology to release.** `pair` has been idle, and lab 30 needs it.

??? info "Resource notes"
    Compiles and a `diff`. `pair` is idle throughout, and no guest changes size.
