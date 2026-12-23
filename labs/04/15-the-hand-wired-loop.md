<a id="the-hand-wired-loop"></a>
# Build artifact 1: every moving part wired by hand

!!! abstract "At a glance"
    **You will build:** the phase's centre. It's a `client-go` operator in `build/04-operator-clientgo/` that reconciles `Ensemble` objects. The informer, lister, rate-limiting workqueue, key-enqueuing handlers, `syncHandler`, finalizer and status subresource are **all written by you**, and it runs as `go run` against a live cluster. This is [stage 1](../../strands/build-mechanics.md#two-stages). [Stage 2](19-stage-2-and-the-role-you-write-yourself.md) is a separate lab, so it isn't a tax paid on every keystroke.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up with the `Ensemble` CRD installed. The operator runs on [`forge`](../../strands/lab-topologies.md#build-guest) against the cluster's API. As far as the apiserver can tell, that's no different from a controller running inside the cluster. You need [the generated clientset](14-generate-the-clientset.md), [the workqueue measurements](07-the-hot-loop-and-the-backoff-that-hides-it.md) for the retry policy, and [4.C4](12-4c4-act-before-the-cache-is-synced.md) for the one line that must come before the first reconcile.

    **Keep it running:** the operator, the `alpha` Ensemble and both namespaces. The next four labs drive this artifact.

## Why this matters

You've read `sample-controller` and taken the informer apart. Now you write every piece yourself, so that when `kubebuilder` generates them in [lab 31](31-scaffold-the-same-operator.md), you know what each one replaced. The seven requirements below are an interface, not an implementation. They're what the gate in [lab 16](16-envtest-is-a-real-apiserver.md) and the drills after it hold you to.

## Build

```
build/04-operator-clientgo/
  cmd/operator/main.go     flags, clients, informer factory, signal handling, Run
  pkg/controller/
    controller.go          the struct, NewController, Run, runWorker, processNextItem
    sync.go                syncHandler: the reconcile
    children.go            the desired ConfigMap set, and the owner reference
    registry.go            the cross-namespace entry, and its removal
    status.go              conditions, observedGeneration, readyVoices
```

What it must satisfy:

1. **Two event sources, one queue.** A handler on `Ensemble` enqueues the object's own key. A handler on `ConfigMap` maps a child back to its owner and enqueues *that* key. The second is what makes [the stomp](05-stomp-it-back.md) work. It must ignore ConfigMaps whose controller owner reference is missing or points elsewhere.
2. **`WaitForCacheSync` before the first `Get` from the queue.** One line, for [the reason you constructed](12-4c4-act-before-the-cache-is-synced.md).
3. **A `syncHandler(key string) error` that is a pure function of the cluster's state.** It reads the `Ensemble` from the lister, computes the desired child set from `spec.voices`, and creates or deletes to close the gap. It never reads which delta woke it and never carries state between calls. Children are named deterministically. That choice is load-bearing, and [lab 22](22-expectations-or-over-create.md) is where it pays off.
4. **The `NotFound` branch.** A key can arrive for an object that no longer exists. That's normal and it isn't an error. Returning an error there produces [the hot loop you measured](07-the-hot-loop-and-the-backoff-that-hides-it.md), against an object nobody can fix.
5. **A finalizer**, `academy.k3ii.dev/registry-cleanup`, added on the first reconcile and removed only after the registry entry is gone. The order is the whole pattern: on a delete, `deletionTimestamp` is set and the object stays; you do the cleanup; you remove the finalizer; the apiserver then actually deletes it. Get the order wrong and the entry leaks. [4.C2](25-4c2-a-finalizer-that-never-completes.md) is the failure of the middle step.
6. **A status write through the subresource**, carrying `readyVoices`, `observedGeneration` and a `Ready` condition with a reason. It must be `UpdateStatus` or a status patch. Writing status through the main resource is the bug [lab 16](16-envtest-is-a-real-apiserver.md) catches.
7. **Requeue on error, `Forget` on success**, through the rate-limiting queue. This is the single line [the capstone](../../phases/04-controllers.md#capstone) asks you to cite, so put it somewhere you can point at.

## Gate

[`envtest`](../../strands/build-mechanics.md#gates), in [the next lab](16-envtest-is-a-real-apiserver.md). A `go run` that behaves is evidence. The gate is a harness.

## Steps

### 1. Start the operator

```sh
cd ~/src/k8s-academy/build/04-operator-clientgo
go run ./cmd/operator --kubeconfig=$HOME/.kube/config -v=2
```

:white_check_mark: **Expect:** the operator logs that its caches synced and then waits. Leave it running and use a second session for the rest.

### 2. Create an `Ensemble`

```sh
kubectl create namespace academy-registry
kubectl -n academy-lab apply -f - <<'EOF'
apiVersion: academy.k3ii.dev/v1alpha1
kind: Ensemble
metadata: {name: alpha}
spec: {voices: 3, registryNamespace: academy-registry}
EOF
kubectl -n academy-lab get configmaps
kubectl -n academy-registry get configmap ensemble-registry -o yaml
```

:white_check_mark: **Expect:**

- Three ConfigMaps, `alpha-voice-1` to `alpha-voice-3`, beside `kube-root-ca.crt`.
- `ensemble-registry` in `academy-registry` with one key, `alpha`.

### 3. Scale it, then delete a child

```sh
kubectl -n academy-lab patch ensemble alpha --type=merge -p '{"spec":{"voices":5}}'
kubectl -n academy-lab delete configmap alpha-voice-2
kubectl -n academy-lab get configmaps
kubectl -n academy-lab get ensemble alpha -o yaml
```

:white_check_mark: **Expect:**

- Five children, and `alpha-voice-2` back within a second.
- `status.readyVoices` tracks the count, and `status.conditions[Ready]` flips with a reason.

### 4. Delete the `Ensemble` and watch the two cleanups

```sh
kubectl -n academy-lab delete ensemble alpha
kubectl -n academy-lab get configmaps
kubectl -n academy-registry get configmap ensemble-registry -o yaml
```

:white_check_mark: **Expect:**

- The five children are gone, **removed by the garbage collector, not by your code**. You never wrote a delete for them.
- The `alpha` key is gone from `ensemble-registry`, **removed by your code**, because nothing else can.

**Why:** this asymmetry is the lab's real observable. State it out loud in the write-up: **the two cleanups look the same from outside and are done by different machines.** One is the cluster's, and one is yours.

### 5. Put `alpha` back

The next labs drive `alpha`, starting from three voices. Re-apply it:

```sh
kubectl -n academy-lab apply -f - <<'EOF'
apiVersion: academy.k3ii.dev/v1alpha1
kind: Ensemble
metadata: {name: alpha}
spec: {voices: 3, registryNamespace: academy-registry}
EOF
```

:white_check_mark: **Expect:** three children and the registry key back within a second.

## Takeaway

> Your code owns what the garbage collector can't reach. Everything else, you only describe.

## Write down

- [ ] [The checklist's](../../phases/04-controllers.md#checklist) 4.3 artifact: the five hand-wired parts mapped to their `sample-controller` equivalents.
- [ ] The requeue line, with its `file:line` in your own code.

## Clean up

Nothing to delete. Leave the operator, the `alpha` Ensemble and both namespaces in place. The next four labs drive this artifact. The topology stays up.

??? info "Resource notes"
    One more Go process on `forge`, in the shape [the strand measured at 564 MiB peak while linking](../../strands/build-mechanics.md#measurements), and a fraction of that while running. `pair` gains a handful of ConfigMaps. No change to the phase's 6.5GB steady state.
