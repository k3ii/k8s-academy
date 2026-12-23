<a id="find-your-container-in-config-json"></a>
# Find your script inside the OCI runtime spec

!!! abstract "At a glance"
    **You will build:** one more column in [your flag mapping](21-docker-flags-to-primitives.md): the field in an OCI `config.json` that carries the same setting.

    **Before you start:** the finished table from [lab 21](21-docker-flags-to-primitives.md). No topology is used. This is reading and typing on any machine with a browser and a git clone. `bare` can stay up or come down.

## Why this matters

This is [the phase's ecosystem item](../../phases/00-linux-primitives.md#ecosystem), and it's **read, don't run**: you already built what `runc` is. Every row you need is already in your table. This lab only asks where the productised form writes it down. The finding is that the mapping is nearly one-to-one, so a container runtime is just a program that reads that JSON and makes the syscalls you made by hand.

## Steps

### 1. Read the spec

Open [`opencontainers/runtime-spec`](https://github.com/opencontainers/runtime-spec) and read `config.md` and `config-linux.md`. Read the schema, not the prose introduction.

:white_check_mark: **Expect:** you can find the fields for namespaces, resources, capabilities, the root and mounts.

### 2. Find your six capstone steps in it

Answer each question from the document, and confirm the field path:

- **`linux.namespaces`** is a *list of objects*, not a set of flags. What is the second field of each object for? What does it let a runtime do that `unshare` flags can't?
- **`linux.resources.memory`**: which fields match `memory.max`, `memory.high` and `memory.swap.max`? Which one has no cgroup v2 equivalent at all?
- **`process.capabilities`** lists five sets. Compare them with the five `Cap*` lines from [lab 17](17-drop-a-capability.md). Which one does the spec make you set explicitly that `capsh --drop` handled implicitly?
- **`root.path`** and **`root.readonly`**: the spec says the runtime does a `pivot_root` *or* a `chroot`. Find that sentence. Which does it prefer, and when?
- **`mounts`**: find where propagation is set, and match it to the modes from [lab 15](15-mount-propagation.md).

:white_check_mark: **Expect:** every question has an answer in the spec, and each answer becomes an entry in your new column.

### 3. Read one implementation

Read [`opencontainers/runc`](https://github.com/opencontainers/runc), not for code to copy, but to find where it does what you did:

```sh
git clone --depth 1 https://github.com/opencontainers/runc
grep -rn 'pivot_root\|PivotRoot' runc/libcontainer/rootfs_linux.go | head
grep -rn 'func (c \*Container) Start\|func (c \*Container) Create' runc/libcontainer/container_linux.go
```

In `libcontainer/container_linux.go` and `libcontainer/rootfs_linux.go`, find the `pivot_root` call and the cgroup path writes.

:white_check_mark: **Expect:** you can cite the function name for each one.

### 4. Answer: what does `runc` do that `contain.sh` doesn't?

Aim for four or five specific items, not a general "it's more robust". The ones worth finding:

- hooks
- the console socket
- the `create`/`start` split
- cgroup v1 compatibility
- rootless mode

:white_check_mark: **Expect:** the `create`/`start` split is the largest real difference.

**Why:** it lets a supervisor set up a container now and start it later. That's the same supervision gap that [lab 21](21-docker-flags-to-primitives.md) found has no kernel primitive.

## Takeaway

> A container runtime is a program that reads `config.json` and makes the syscalls you made by hand.

## Write down

- [ ] The new `config.json` column in your table.
- [ ] Your four or five answers to step 4.
- [ ] One sentence to re-read in [Phase 11](../../phases/11-synthesis.md). The synthesis capstone traces `kubectl run` down to a `runc` invocation. `runc` bottoms out in `config.json`, which bottoms out here.

??? question "Check yourself"
    Why does `runc` split `create` from `start`, when `contain.sh` does both in one go?

    ??? success "Answer"
        So a supervisor can set the container up first and start it later. Supervision has no kernel primitive, so the runtime leaves room for something above it to do that job.

## Clean up

Nothing was provisioned. **This is the end of Phase 0's lab chain.** Run [the teardown](../../strands/lab-topologies.md#teardown) and destroy `bare` before you start [Phase 1](../../phases/01-operate-shallow.md), which needs the RAM for a real cluster.
