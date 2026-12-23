<a id="scaffold-the-same-operator"></a>
# Scaffold the same operator, and change nothing about the test

!!! abstract "At a glance"
    **You will build:** build artifact 2, `build/04-operator-kubebuilder/`. It's a `kubebuilder` project that reconciles **the same `Ensemble` CRD to the same behaviour** as [the hand-wired operator](15-the-hand-wired-loop.md). It's gated by [the same `envtest` file](16-envtest-is-a-real-apiserver.md), copied across **unmodified**. Holding the test fixed is what makes [the diff](33-the-diff.md) a comparison, not two anecdotes.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with the build on [`forge`](../../strands/lab-topologies.md#build-guest) as usual. This rests on all of [module 4.3](../../phases/04-controllers.md#m4-3). You meet the scaffold *after* the hand-wiring on purpose, so `controller-gen`, `Reconcile(ctx, req)` and `zz_generated.deepcopy.go` read as recognition. If any of it still looks like magic, go back to [the hand-wired loop](15-the-hand-wired-loop.md) rather than pushing on.

    **Keep it running:** leave `make run` up for [lab 32](32-the-same-kill-a-different-graceful.md), which kills it.

## Why this matters

A framework comparison is only honest if the job and the test stay the same. Here only the wiring changes, so every difference you find belongs to `kubebuilder` and `controller-runtime`, not to a changed requirement. The scaffold also reveals what your hand-written code got right without knowing it. Labs [32](32-the-same-kill-a-different-graceful.md) and [33](33-the-diff.md) build on this artifact.

## Setup

### 1. Stop artifact 1

The two operators manage the same CRD. Running both would be [4.C3](30-4c3-two-replicas-no-leader-election.md) with extra steps.

```sh
kubectl -n academy-build scale deploy academy-operator --replicas=0
```

Leave the CRD and the existing Ensembles in place. Artifact 2 inheriting artifact 1's live objects isn't a complication; it's a free test.

:white_check_mark: **Expect:** `kubectl -n academy-build get pods -l app=academy-operator` shows no pods.

## Build

### 1. Scaffold the project

```sh
mkdir -p ~/k8s-academy/build/04-operator-kubebuilder && cd $_
kubebuilder init --domain k3ii.dev --repo github.com/k3ii/k8s-academy/build/04-operator-kubebuilder
kubebuilder create api --group academy --version v1alpha1 --kind Ensemble --resource --controller
```

:white_check_mark: **Expect:** `cmd/main.go`, `api/v1alpha1/ensemble_types.go`, `internal/controller/ensemble_controller.go`, `internal/controller/suite_test.go`, a `Makefile` and a `config/` tree.

### 2. Make five edits, and no more

1. **Paste the same `EnsembleSpec` and `EnsembleStatus`** from [the type you fixed in lab 14](14-generate-the-clientset.md) into `api/v1alpha1/ensemble_types.go`. Express the validation as markers instead of hand-written schema: `+kubebuilder:validation:Minimum=1` and `Maximum=8` on `Voices`, `+kubebuilder:subresource:status` and `+kubebuilder:printcolumn` on the type. As you type each one, note which hand-written lines it stands in for.
2. **Port the reconcile body** from `pkg/controller/sync.go`. It should port nearly word for word. It was already a pure function of cluster state keyed by a name, which is the shape `Reconcile(ctx, req)` demands. Wherever it *doesn't* port cleanly, write down why. That's a finding about your hand-wired code, not about the framework.
3. **Keep the finalizer, the children and the registry entry** with the same names and meaning: `academy.k3ii.dev/registry-cleanup`, `<name>-voice-N`, and the same key in the same namespace. If the names drift, [the drills](25-4c2-a-finalizer-that-never-completes.md) stop being repeatable against this artifact.
4. **Set the manager's watches:** `Owns(&corev1.ConfigMap{})` for the children, and whatever you need for the registry ConfigMap. Say which hand-wired lines each one replaces before you check the answer in [the diff](33-the-diff.md).
5. **Copy the `envtest` suite in unchanged.** Same file, same four assertions, adjusted only for package and import paths. Changing an assertion to make it pass is the one move that destroys the exercise. If one fails, artifact 2 is wrong.

:white_check_mark: **Expect:** `go build ./...` succeeds.

### 3. Generate and run

```sh
make manifests generate
make install          # applies config/crd/bases/…
make run              # stage 1: the binary runs on forge against the cluster
```

:white_check_mark: **Expect:** the operator starts and then does nothing, because the world already matches.

**Why:** that's the right first result. Two independently written controllers agreeing on desired state is the level-triggered property, shown by accident.

`make run` takes noticeably longer to start than your `go run` did. The manager builds its cache and waits for it to sync before it starts any controller. That's [`WaitForCacheSync`](12-4c4-act-before-the-cache-is-synced.md), and the framework doesn't let you forget it.

## Gate

[Tier 1](../../strands/build-mechanics.md#gates): `make test`, which runs `envtest`, with the test file byte-identical to artifact 1's apart from imports.

Stop `make run` while the tests run, and start it again afterwards. `envtest` starts its own `kube-apiserver` and `etcd`, and [lab 16's rule](16-envtest-is-a-real-apiserver.md) is not to run both at once on `forge`.

```sh
make test
```

:white_check_mark: **Expect:** all four assertions pass.

Plus one live check: artifact 2 picked up artifact 1's objects and left them alone. There's no ConfigMap churn, and no `resourceVersion` bump on the existing Ensembles beyond a status write.

```sh
kubectl get ensembles -A -o custom-columns=NS:.metadata.namespace,NAME:.metadata.name,RV:.metadata.resourceVersion
kubectl get configmaps -A -l academy.k3ii.dev/ensemble -o custom-columns=NS:.metadata.namespace,NAME:.metadata.name,RV:.metadata.resourceVersion
```

:white_check_mark: **Expect:** run both again a minute later. The ConfigMap `resourceVersion`s haven't moved.

## Verify from outside

Compare the generated CRD with the one you wrote by hand in [lab 14](14-generate-the-clientset.md):

```sh
kubectl get crd ensembles.academy.k3ii.dev -o yaml > /tmp/crd-generated.yaml
diff <(yq '.spec.versions[0].schema' /tmp/crd-generated.yaml) \
     <(yq '.spec.versions[0].schema' ~/k8s-academy/build/04-operator-clientgo/config/crd.yaml)
```

:white_check_mark: **Expect:** the generated schema is stricter than yours.

- Fields you left optional are `required`. `controller-gen` makes a field required unless its JSON tag has `omitempty` or it's marked `+optional`.
- Your markers appear as `minimum`, `maximum`, the status subresource and the printer columns.
- Read every difference, including any `x-kubernetes-preserve-unknown-fields` you did or didn't think about, and decide which version you'd rather ship. Some of the generated strictness beats what you wrote. At least one thing doesn't, and finding it is the point.

Then open `api/v1alpha1/zz_generated.deepcopy.go` beside the one `deepcopy-gen` generated for you in [lab 14](14-generate-the-clientset.md).

:white_check_mark: **Expect:** the same shape of code, from a different tool. `controller-gen object` reads `+kubebuilder:object:root`; `deepcopy-gen` read your `+k8s:deepcopy-gen` tags.

## Takeaway

> The scaffold changed the wiring and left the reconcile alone. A test that didn't change is what lets you say so.

## Write down

- [ ] The markers, with the hand-written lines each one replaces.
- [ ] The CRD schema diff, with a verdict on each difference.
- [ ] The one place your reconcile body didn't port cleanly.

## Clean up

Leave `make run` up; [lab 32](32-the-same-kill-a-different-graceful.md) kills it. **The topology stays.**

??? info "Resource notes"
    [The same 564 MiB build shape](../../strands/build-mechanics.md#measurements) as artifact 1. Artifact 1 is scaled to zero, so this is a swap, not an addition. `make test` runs `envtest`, so [the one-thing-at-a-time rule from lab 16](16-envtest-is-a-real-apiserver.md) applies here too, for the same reason.
