<a id="seccomp-one-syscall"></a>
# A filter that kills on a syscall, not on a permission

!!! abstract "At a glance"
    **You will learn:** seccomp denies by syscall number, whatever the privilege. A process running as root with every capability still dies on a filtered call. Capabilities and seccomp are two independent gates, and a program can pass one and fail the other.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root. Do [lab 17](17-drop-a-capability.md) first.

## Why this matters

In lab 17 you took away a permission. Seccomp works differently: it doesn't care who you are, only which syscall you make. Its default symptom is also different. The process doesn't get an error message, it just dies. That's why a seccomp denial often looks like an unexplained crash. Knowing both gates is the frame for attacking containers in [Phase 10](../../phases/10-security.md).

## Setup

You need a way to install a filter without writing a BPF program by hand. This lab uses a transient systemd **service**: `systemd-run` without `--scope`. `SystemCallFilter=` is an execution setting, so it only applies to services. A `--scope` unit wraps a process that's already running and ignores it.

The filter lists both `mkdir` and `mkdirat`. Depending on the libc and the tool, `mkdir` can reach the kernel through either one.

??? info "Prefer to write it yourself?"
    A short C program can install the same filter with `libseccomp` (`apt install libseccomp-dev`), using `seccomp_rule_add(ctx, SCMP_ACT_KILL, SCMP_SYS(mkdir), 0)` and the same for `mkdirat`. It proves the same thing.

## Steps

### 1. Make a directory with no filter

```sh
mkdir /tmp/works
```

:white_check_mark: **Expect:** it succeeds. You are root, with all capabilities and no filter.

### 2. Deny `mkdir` with the default kill action

```sh
systemd-run --pty --wait --collect \
  -p SystemCallFilter='~mkdir mkdirat' \
  mkdir /tmp/blocked
dmesg | tail -3      # the audit line naming the syscall
```

:white_check_mark: **Expect:**

- `mkdir` prints nothing. `systemd-run` reports the service finished with result `signal`, and the main process was killed with **`SYS`** (`SIGSYS`, signal 31), not `EPERM`.
- `dmesg` has an audit line with `sig=31` and the syscall number.
- `/tmp/blocked` doesn't exist.

**Why:** there's no error return, no `errno`, and no chance for the program to handle it. That's why a seccomp denial often shows up as a crash, not a permission message. Run directly in a shell, the same death shows as exit status 159 (128 + 31).

### 3. Switch the action to "return `EPERM`"

```sh
systemd-run --pty --wait --collect \
  -p SystemCallFilter='~mkdir mkdirat' -p SystemCallErrorNumber=EPERM \
  mkdir /tmp/blocked
```

:white_check_mark: **Expect:** `mkdir: cannot create directory '/tmp/blocked': Operation not permitted`. This time the call returns `-EPERM`, and the program can carry on.

### 4. Confirm the process was still fully privileged

Read the state from inside a filtered service, then from your own shell:

```sh
systemd-run --pty --wait --collect -p SystemCallFilter='~mkdir mkdirat' \
  grep -E '^(Seccomp|Seccomp_filters|CapEff)' /proc/self/status
grep -E '^(Seccomp|Seccomp_filters|CapEff)' /proc/self/status
```

:white_check_mark: **Expect:**

- Inside, `Seccomp` is `2` (filter mode) and `Seccomp_filters` is at least `1`. Outside, both are `0`.
- `CapEff` is the same full mask in both. Privilege was never the question.

### 5. Name the two gates in your own words

Compare with [lab 17](17-drop-a-capability.md). There, the process lost a capability and the kernel refused one kind of socket. Here, the process kept every capability and the kernel refused one syscall number.

:white_check_mark: **Expect:** one sentence in your notes for each gate.

### 6. Try to remove the filter

From inside the filtered process, try to remove the filter.

:white_check_mark: **Expect:** you can't. This is deliberate: a filter is one-way.

**Why:** because a filter can't be removed, the kernel requires `no_new_privs` before an unprivileged process may install one.

## Takeaway

> Capabilities ask *may this process do X*. Seccomp asks *may this process make call number N*.

A container hardened with one and not the other has closed only one of two doors. You'll attack from that angle in [Phase 10](../../phases/10-security.md).

## Write down

- [ ] The two actions and their two very different symptoms (`SIGSYS` versus `EPERM`).
- [ ] The takeaway line that tells the two gates apart.

??? question "Check yourself"
    A program inside a container exits with status 159 and prints nothing. `CapEff` is full. What should you suspect first?

    ??? success "Answer"
        A seccomp filter with a kill action. 159 is 128+31, which is `SIGSYS`. Check `dmesg` for the audit line that names the syscall.

## Clean up

The filter dies with its service, and `--collect` removes the unit. Remove the test directory:

```sh
rmdir /tmp/works
```

Keep the guest up for the next lab.
