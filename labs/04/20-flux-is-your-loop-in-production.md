<a id="flux-is-your-loop-in-production"></a>
# Someone else's reconcile loop, read the day after you wrote yours

!!! abstract "At a glance"
    **You will learn:** every part you hand-wired appears in `fluxcd/kustomize-controller`, and you can cite the file for each: the entry point, the re-read, the finalizer, the status conditions and the requeue. You can also name the two things it has that yours doesn't, and say why each is a production requirement rather than a refinement.

    **Before you start:** no topology. This is reading, on [`forge`](../../strands/lab-topologies.md#build-guest). You need [the hand-wired loop](15-the-hand-wired-loop.md) and [its gate](16-envtest-is-a-real-apiserver.md). This is the hands-on for [the phase's ecosystem section](../../phases/04-controllers.md#ecosystem).

## Why this matters

Reading a mature controller is a reality check only while your own is fresh enough to be embarrassing. That's why this lab sits here and not at the end of the phase. The shapes will line up almost row for row: what you wrote isn't a toy version of Flux, it's the same construction with fewer features. The two features it adds are the whole GitOps argument.

## Setup

### 1. Clone and record the commit

```sh
cd ~/src && git clone --filter=blob:none https://github.com/fluxcd/kustomize-controller
cd kustomize-controller && git log -1 --format='%H %cd'
```

:white_check_mark: **Expect:** a commit sha and date. Record the sha with your citations, [as always](../../strands/source-archaeology.md#drills).

## Steps

### 1. Fill the mapping table

Give a `file:line` from *their* tree and one from *yours*:

| Part | `kustomize-controller` | `build/04-operator-clientgo` |
|---|---|---|
| the reconcile entry point | | |
| where the object is re-read | | |
| the finalizer constant, and where it is added | | |
| the finalizer's cleanup, and where it is removed | | |
| the status condition types | | |
| the requeue on error | | |
| the requeue on **success** | | |

Start in `internal/controller/kustomization_controller.go` and `api/v1/kustomization_types.go`.

:white_check_mark: **Expect:** six rows filled on both sides, and the last row empty on yours.

**Why:** the queue itself isn't in their tree. It lives in `controller-runtime`, which [module 4.6](../../phases/04-controllers.md#m4-6) scaffolds for you. Everything else has a direct counterpart.

### 2. Follow the success requeue to the CRD

The last row has no counterpart in your operator. Find what it requeues after, where that duration comes from, and follow it back to the field on the CRD that sets it.

:white_check_mark: **Expect:** the success path returns `RequeueAfter` with a jittered `obj.GetRequeueAfter()`, which is `spec.interval` on the `Kustomization`.

### 3. Answer two questions from the source

Use the source, not the docs:

- **What does this controller do when nothing has changed?** Trace one full reconcile of an unchanged object. Say what work it does and what writes it makes.
- **Where is drift corrected?** Find where the desired manifests meet the live cluster, and name the function that applies the difference.

:white_check_mark: **Expect:**

- An unchanged object still gets the full pass: fetch the source artifact, build, server-side apply, health check, status patch.
- Drift is corrected in `apply`, through `ApplyAllStaged` from `fluxcd/pkg/ssa`. Server-side apply dry-runs every object and applies only those that differ. When something changed, it emits an event listing them.

## Takeaway

> A controller whose desired state lives outside Kubernetes must poll, so its interval is part of its API, not a tuning knob.

The two additions, stated precisely:

- **A reconcile interval on the object.** Yours reacts to events. This one also reacts to *time*, because what it reconciles against, a Git commit, is outside the cluster and produces no watch events. It's also the answer to [lab 18's](18-forget-to-requeue.md) stuck-forever case, reached from a different direction.
- **Drift correction on every pass.** It re-applies the full desired set each time, and when a human has edited a managed object, it puts it back and reports what it changed in an event.

That second point closes [the gap P1 opened](../../phases/01-operate-shallow.md). `helm upgrade` rendered templates and left: delete something it made and it stayed gone. This controller re-derives the same desired state on every pass and puts it back. That's [the stomp from lab 5](05-stomp-it-back.md), running in production against a Git repository. The GitOps argument is that difference and nothing more.

## Write down

- [ ] The completed table, with both trees' shas.
- [ ] One paragraph naming the two additions and what each buys.

[P12](../../phases/12-gitops-platform.md) runs this software. This is the only place in the curriculum where its *source* is read against code you wrote, and P12 starts from this write-up.

??? question "Check yourself"
    Your operator has no reconcile interval. Why is that defensible for it and not for Flux?

    ??? success "Answer"
        Everything your operator reconciles against lives in the cluster, so every change produces a watch event. Flux's desired state is a Git commit, which produces no event, so only time can tell it something changed.

## Clean up

Keep the clone; P12 wants it. The topology stays up.

??? info "Resource notes"
    A blobless clone is a few tens of MB on `forge`. Nothing is deployed. Flux's four controllers are [P12's](../../phases/12-gitops-platform.md) budget, on a different topology. Installing them here would spend `pair`'s headroom on something this lab doesn't need.
