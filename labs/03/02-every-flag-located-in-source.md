<a id="every-flag-located-in-source"></a>
# Every flag you passed, found being read

!!! abstract "At a glance"
    **You will learn:** for each flag you gave `kube-apiserver`, there's a `file:line` where its value is *registered* and a second where it's *consumed*, and you can produce both. The flag you can't locate is the one you don't really control.

    **Before you start:** [the hop table](01-hand-wire-the-control-plane.md) from lab 1, and the flag you couldn't explain. No topology is used. You work on [`forge`](../../strands/lab-topologies.md#build-guest), which is always up.

    **Keep it running:** the clone you make here is used for the whole phase.

## Why this matters

This is [module 3.0's source question](../../phases/03-api-machinery.md#m3-0), answered with a method instead of a guess. A flag stops being a string you typed and becomes a line of code you can read. The clone you make here is the tree every later `file:line` in the phase is checked against, including the capstone's.

## Setup

### 1. Clone `k/k` on `forge`

Clone it [blobless](../../strands/source-archaeology.md#clone). Every `file:line` in the capstone must be true against *this* tree at *this* sha:

```sh
mkdir -p ~/src && cd ~/src
git clone --filter=blob:none https://github.com/kubernetes/kubernetes.git
cd kubernetes && git log -1 --format='%H %cd' --date=short
```

:white_check_mark: **Expect:** one line with a sha and a date. Record the sha in `journal/` now.

**Why:** don't use `--depth 1`, for the same reason as in [P2](../../phases/02-etcd.md#m2-0). [Lab 30](30-how-a-crd-gets-its-storage.md) and the capstone both need history.

## Steps

### 1. Pick five flags

Take `--etcd-servers`, `--client-ca-file`, `--service-account-issuer`, `--authorization-mode`, and the one you couldn't explain.

:white_check_mark: **Expect:** five flags written down.

### 2. Find where each is registered

Flags are declared as string literals, so grep for the literal, not for a Go identifier:

```sh
cd ~/src/kubernetes
grep -rn '"etcd-servers"' --include=*.go | grep -v _test.go
```

:white_check_mark: **Expect:** each flag lands in one of three places:

- `staging/src/k8s.io/apiserver/pkg/server/options/`: `--etcd-servers`, `--client-ca-file`.
- `pkg/kubeapiserver/options/`: `--service-account-issuer`, `--authorization-mode`.
- `cmd/kube-apiserver/app/options/`: a few flags only the `kube-apiserver` command has, such as `--service-cluster-ip-range`.

**Why:** the split answers a question you didn't ask: which flags belong to *an* apiserver (the generic library in `staging/`), and which belong to *the* Kubernetes apiserver.

### 3. Find where each is consumed

Consumed means the place where the field the flag wrote is read to build something. Start at the `AddFlags` method that registered the flag, note the struct field it binds to, then follow that field:

```sh
grep -rn 'ServerList' --include=*.go staging/src/k8s.io/apiserver/pkg/ | grep -v _test.go
```

:white_check_mark: **Expect:** the chain *flag → options struct field → `Config` field → something constructed*. In v1.35 most of the construction happens in `pkg/controlplane/apiserver/config.go` (`BuildGenericConfig`, `BuildAuthorizer`), which `cmd/kube-apiserver/app/server.go` calls. Name all four links for at least two of your five flags.

### 4. Repeat for two other components

Do the same for one flag you passed the **kubelet** and one you passed the **controller-manager**, so the method isn't specific to the apiserver. `--allocate-node-cidrs` is a good controller-manager choice. You've already seen its effect from the outside in [P1](../../phases/01-operate-shallow.md#m1-1).

:white_check_mark: **Expect:** two more rows with a registration site and a consumption site.

### 5. Date each registration site

For each of the seven, take the registration `file:line` from the grep and ask `git log` when it was last touched:

```sh
git log -1 --format='%h %cd %s' --date=short -L <line>,<line>:<path>
```

:white_check_mark: **Expect:** one commit per flag, with a date and a subject.

:warning: **If it's slow**, that's the blobless clone fetching old blobs on demand. Let it finish.

### 6. Name the two awkward flags

:white_check_mark: **Expect:**

- `--authorization-mode` has the longest distance between registration and effect. "Consumed" is debatable here: the value selects which authorizers get built, so the consumption site is a constructor, not a comparison. Say so, rather than forcing it into the four-step chain.
- `--service-account-issuer` is the trap. It's registered where you wouldn't look, it's validated in more than one place, and its value ends up in two consumers: the token signer (which uses the first value) and the token authenticator (which accepts every value). That's why a mismatched issuer gives a token that nobody rejects when it's issued and everybody rejects when it's used.

## Takeaway

> A flag is a struct field with a name on it. If you can't find the line that reads the field, you don't know what the flag does.

## Write down

- [ ] The five-flag table, with two `file:line`s each and the sha they're true at.
- [ ] One sentence on the flag whose consumption site you couldn't pin down.

A citation you haven't opened doesn't count. [That standard is P2's](../../strands/source-archaeology.md#drills), and it's now assumed.

## Clean up

Nothing to delete. **The clone stays for the whole phase.** It's on `forge`, which no teardown reaches. No topology is up.
