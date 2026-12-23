<a id="envtest-is-a-real-apiserver"></a>
# The gate: four assertions a fake client would pass and a real API server fails you on

!!! abstract "At a glance"
    **You will build:** `build/04-operator-clientgo/` passing [its gate](../../strands/build-mechanics.md#gates). That's an `envtest` suite that starts a genuine `kube-apiserver` and `etcd` out of cluster, installs the CRD, runs your reconciler against it, and asserts four things **chosen because a fake client agrees with whatever you wrote**.

    **Before you start:** no topology. `envtest` is a real control plane in two processes on [`forge`](../../strands/lab-topologies.md#build-guest). [`pair`](../../strands/lab-topologies.md#pair) stays up, but **stop the stage-1 operator from [lab 15](15-the-hand-wired-loop.md)** before you run the suite (see Resource notes). The suite tests that artifact and nothing else.

## Why this matters

A suite you wrote yourself is good practice and bad evidence. This one counts because the *API semantics* under test are upstream's, not yours: you choose the surface, the apiserver decides the answers. [Lab 31](31-scaffold-the-same-operator.md) runs this same file, unmodified, against the `kubebuilder` version. That's what makes [the diff](33-the-diff.md) a comparison rather than a story.

## Setup

### 1. Fetch the envtest binaries

```sh
go install sigs.k8s.io/controller-runtime/tools/setup-envtest@latest
export KUBEBUILDER_ASSETS=$(setup-envtest use 1.35.x -p path)
ls $KUBEBUILDER_ASSETS
```

:white_check_mark: **Expect:** `etcd`, `kube-apiserver` and `kubectl`. These are real binaries, not stubs, and that `ls` is the argument for this gate in one line.

**Why `1.35.x`:** without a version, `setup-envtest` fetches the newest release. Pinning it to `pair`'s minor version means the suite tests the API your cluster serves.

### 2. Add the `envtest` package at a matching version

The suite imports `sigs.k8s.io/controller-runtime/pkg/envtest`. controller-runtime `v0.23.x` is the line built on client-go `v0.35`:

```sh
cd ~/src/k8s-academy/build/04-operator-clientgo
go get sigs.k8s.io/controller-runtime@v0.23
```

:white_check_mark: **Expect:** `go.mod` gains controller-runtime `v0.23.x`, and `k8s.io/client-go` stays at `v0.35.x`.

:warning: **If you `go get` controller-runtime `@latest`**, it drags `k8s.io/client-go` forward to a newer minor, and your generated code no longer matches the library.

## Build

`pkg/controller/suite_test.go`:

- start the environment with `CRDDirectoryPaths: []string{"../../config"}` (the path is relative to the package directory, where `go test` runs) and `ErrorIfCRDPathMissing: true`;
- build a client from the environment's `*rest.Config`;
- start your controller against that config;
- stop the controller, then the environment, in the teardown.

**The four assertions,** each with the fake-client answer beside it. "Fake client" here means the `fake` clientset `code-generator` wrote for you, which is the one a client-go operator would unit-test with. The contrast is what makes them worth writing:

| Assertion | What the generated fake clientset does |
|---|---|
| Update an `Ensemble` from a stale copy → `409 Conflict`, and the reconcile retries rather than clobbers | accepts it silently; last writer wins, forever |
| Create with `spec.voices: 99` → rejected by the CRD's schema | accepts it; your reconcile then creates 99 ConfigMaps |
| Write `status` → `metadata.generation` **unchanged**; write `spec` → generation **increments** | never sets `generation` at all, so `observedGeneration` logic is untestable |
| Delete an `Ensemble` carrying the finalizer → object still readable, `deletionTimestamp` set | deletes it immediately; the finalizer path never runs |

Assertion three finds real bugs. A controller that writes status through the main resource passes every unit test ever written. Then, in a cluster, it bumps `generation` on every status write. That makes `observedGeneration` meaningless and turns a quiet operator into one that reconciles itself in a circle.

:warning: **`envtest` runs no `kube-controller-manager`.** There's no garbage collector and no namespace controller. Children with owner references are never deleted, and a namespace you delete stays `Terminating`. Don't assert on garbage collection here, and give each test its own namespace instead of deleting and reusing one.

## Gate

This is it. [The strand](../../strands/build-mechanics.md#gates) names `envtest` as the objective harness for both operators, because the API semantics it checks are upstream's.

### 1. Run the suite

```sh
go test ./pkg/controller/... -count=1 -p 1 -v
```

:white_check_mark: **Expect:** all four assertions pass.

### 2. Make one fail on purpose

Delete `maximum: 8` from the CRD schema in `config/` and re-run. Then put it back.

:white_check_mark: **Expect:** the `voices: 99` assertion fails, and passes again once the line is back.

**Why:** **a gate nobody has watched fail is not evidence.**

## Verify from outside

While the suite runs, from a second session:

```sh
ps -o rss=,args= -C kube-apiserver -C etcd
```

:white_check_mark: **Expect:** two processes you didn't start by name. One is the same `kube-apiserver` binary family you hand-started in [P3](../../phases/03-api-machinery.md#m3-1).

## Takeaway

> A fake client agrees with you. A real apiserver tells you about conflicts, schemas, subresources and finalizers, whether you thought of them or not.

## Write down

- [ ] The four assertions, with the failure output of the one you broke.
- [ ] The `setup-envtest` version string.
- [ ] A note that the `kubebuilder` artifact must run this same file unmodified.

## Clean up

The suite stops both binaries itself. Check that nothing survived a failed run:

```sh
pgrep -a kube-apiserver
```

:white_check_mark: **Expect:** no output. A survivor is the one way this lab can quietly cost you 400 MiB for the rest of the day.

No topology to release. `pair` is still up, and [the drill](17-4c1-kill-it-mid-reconcile.md) needs it.

??? info "Resource notes: the phase's one tight spot"
    [`forge` is 1536MB](../../strands/build-mechanics.md#forge). A test run first links the suite, the shape [the strand measured at 564 MiB](../../strands/build-mechanics.md#measurements). Then it runs `kube-apiserver` and `etcd`, which together sit in the high hundreds of MiB. One after the other, that fits with room to spare. **At the same time, it doesn't**, and Go will happily compile one package while another package's test binary is running an apiserver.

    The smallest fix, rather than raising the guest: **`-p 1` on every `go test` in this phase**, and don't leave [the stage-1 operator](15-the-hand-wired-loop.md) running while the suite runs. That would be a third copy of the same code holding informers open. If a run is still killed, `go build ./... && go test -p 1 -count=1` splits the link peak away from the apiserver entirely.

    [P5 raises `forge` to 2560MB](../../strands/build-mechanics.md#p5-split) because a scheduler *link* needs it. Nothing in P4 does, and raising it here would hide a scheduling problem behind memory.
