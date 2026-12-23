<a id="seccomp-one-syscall"></a>
# A filter that kills on a syscall, not on a permission

!!! abstract "At a glance"
    **You will learn:** seccomp denies by syscall number, whatever the privilege. A process running as root with every capability still dies on a filtered call. Capabilities and seccomp are two independent gates, and a program can pass one and fail the other.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root. Do [lab 17](17-drop-a-capability.md) first.

## Why this matters

In lab 17 you took away a permission. Seccomp works differently: it doesn't care who you are, only which syscall you make. Its default symptom is also different. The process doesn't get an error message, it just dies. That's why a seccomp denial often looks like an unexplained crash. Knowing both gates is the frame for attacking containers in [Phase 10](../../phases/10-security.md).

## Setup

You need a way to install a filter without writing a BPF program by hand. Pick one of these, and note which you chose. Both prove the same thing.

- `systemd-run --scope -p SystemCallFilter='~mkdir' ...`
- A short C program that uses `prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, ...)` with `libseccomp` (`apt install libseccomp-dev`).

## Steps

### 1. Make a directory with no filter

```sh
mkdir /tmp/works
```

:white_check_mark: **Expect:** it succeeds. You are root, with all capabilities and no filter.

### 2. Deny `mkdir` with `SCMP_ACT_KILL`

Install a filter that denies exactly `mkdir`, with action `SCMP_ACT_KILL`. Run `mkdir /tmp/blocked` under it, then check the exit status straight away:

```sh
echo "exit=$?"     # 159 (128+31, SIGSYS) under KILL
dmesg | tail       # the audit line naming the syscall
```

:white_check_mark: **Expect:** the process dies of **`SIGSYS`**, not `EPERM`. The exit status is 159, and `dmesg` has an audit line naming the syscall.

**Why:** there's no error return, no `errno`, and no chance for the program to handle it. That's why a seccomp denial often shows up as a crash, not a permission message.

### 3. Switch the action to `SCMP_ACT_ERRNO(EPERM)`

Change the action and run `mkdir /tmp/blocked` again.

:white_check_mark: **Expect:** this time the call returns `-EPERM`. `mkdir` prints a permission error, and the program can carry on.

### 4. Confirm the process was still fully privileged

Inside the filtered process, before the `mkdir` call, read its capabilities. Use `grep Cap /proc/<pid>/status`, or run any capability check first.

:white_check_mark: **Expect:** `CapEff` is unchanged and full the whole time. Privilege was never the question.

### 5. Read the seccomp state inside and outside

```sh
grep -E '^(Seccomp|Seccomp_filters|NoNewPrivs|CapEff)' /proc/self/status
```

Run this both inside the filtered process and in your normal shell.

:white_check_mark: **Expect:** inside, `Seccomp` and `Seccomp_filters` show that a filter is installed. Outside, they don't. `CapEff` is the same in both.

### 6. Try to remove the filter

From inside the filtered process, try to remove the filter.

:white_check_mark: **Expect:** you can't. This is deliberate: a filter is one-way.

**Why:** because a filter can't be removed, the kernel requires `no_new_privs` before an unprivileged process may install one.

## Takeaway

> Capabilities ask *may this process do X*. Seccomp asks *may this process make call number N*.

A container hardened with one and not the other has closed only one of two doors. You'll attack from that angle in [Phase 10](../../phases/10-security.md).

## Write down

- [ ] The two actions and their two very different symptoms (`SIGSYS` versus `EPERM`).
- [ ] Which filter tool you used.
- [ ] The takeaway line that tells the two gates apart.

??? question "Check yourself"
    A program inside a container exits with status 159 and prints nothing. `CapEff` is full. What should you suspect first?

    ??? success "Answer"
        A seccomp filter with a kill action. 159 is 128+31, which is `SIGSYS`. Check `dmesg` for the audit line that names the syscall.

## Clean up

The filter dies with the process. Remove the test directory:

```sh
rmdir /tmp/works
```

Keep the guest up for the next lab.
