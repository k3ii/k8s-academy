<a id="generate-the-clientset"></a>
# The API type you write, and the four things generated from it

!!! abstract "At a glance"
    **You will build:** `build/04-operator-clientgo/`, initialised. It holds the `Ensemble` API type, its CRD manifest, and a `pkg/generated/` tree from `code-generator` with a typed clientset, listers and informers, plus deepcopy functions beside your types. **No controller yet.** This lab is the API and its plumbing. Keeping them apart is what makes [module 4.6's diff](33-the-diff.md) readable.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, for the CRD only. Generation runs on [`forge`](../../strands/lab-topologies.md#build-guest) with no cluster involved. You've done [module 4.3's](../../phases/04-controllers.md#m4-3) `code-generator` reading.

    **Keep it running:** the CRD. Every lab from here needs it.

## Why this matters

Everything generated here is a hand-written file you're choosing not to write. Generating it now, by hand, means you'll be able to name what each file replaced when `kubebuilder` generates it for you in [lab 31](31-scaffold-the-same-operator.md). The type you write here is fixed for the rest of the phase. Two artifacts and eleven labs compare against it, and [P8](../../phases/08-storage.md) points back at it.

## Build

```
build/04-operator-clientgo/
  go.mod
  hack/update-codegen.sh
  pkg/apis/academy/v1alpha1/
    doc.go            +k8s:deepcopy-gen=package and +groupName=academy.k3ii.dev, each on its own line
    types.go          Ensemble, EnsembleSpec, EnsembleStatus, EnsembleList
    register.go       SchemeGroupVersion, Resource, SchemeBuilder, AddToScheme
  config/crd.yaml     the CRD, with a status subresource
  pkg/generated/      written by the generators, never by you
```

`register.go` needs a `Resource(resource string) schema.GroupResource` function. The generated listers call it to build their `NotFound` errors, so without it `pkg/generated/` won't compile.

**The type, fixed here and unchanged for the rest of the phase:**

```go
type EnsembleSpec struct {
    Voices            int32  `json:"voices"`            // 1..8, validated in the CRD schema
    RegistryNamespace string `json:"registryNamespace"` // a namespace that is NOT this one
}
type EnsembleStatus struct {
    ObservedGeneration int64              `json:"observedGeneration,omitempty"`
    ReadyVoices        int32              `json:"readyVoices"`
    Conditions         []metav1.Condition `json:"conditions,omitempty"`
}
```

An `Ensemble` named `alpha` with `voices: 3` means two things:

- three ConfigMaps, `alpha-voice-1` to `alpha-voice-3`, in the `Ensemble`'s own namespace, each owned by it;
- **and** one entry under the key `alpha` in a ConfigMap named `ensemble-registry` in `spec.registryNamespace`.

**The second half isn't decoration.** Owner references can't cross namespaces, so the garbage collector will never clean up the registry entry for you. That's the honest, non-contrived reason a finalizer exists, and it's what [drill 4.C2](25-4c2-a-finalizer-that-never-completes.md) breaks. This CRD-plus-children shape is also what [P8](../../phases/08-storage.md) points back at, when `external-snapshotter` turns out to be the same pattern with a CSI call in the middle. Keep the artifact, and keep the write-up that describes it.

## Steps

### 1. Write the types and predict the four tags

Write `types.go`, `register.go` and `doc.go` with the generator tags. Four tags carry all the weight:

- `+genclient`
- `+genclient:noStatus` (or its absence)
- `+k8s:deepcopy-gen:interfaces=k8s.io/apimachinery/pkg/runtime.Object`
- `+groupName`

For each, write one line on what it changes in the output, **before** you run anything.

:white_check_mark: **Expect:** a four-line prediction table in your journal.

### 2. Run the generators

Use `kube_codegen.sh` from `k8s.io/code-generator`, at the same minor version as your client-go. `generate-groups.sh` is gone. `hack/update-codegen.sh` follows `sample-controller`'s:

```sh
#!/usr/bin/env bash
set -o errexit -o nounset -o pipefail
SCRIPT_ROOT=$(dirname "${BASH_SOURCE[0]}")/..
CODEGEN_PKG=${CODEGEN_PKG:-$HOME/src/code-generator}
source "${CODEGEN_PKG}/kube_codegen.sh"
THIS_PKG=$(cd "${SCRIPT_ROOT}" && go list -m)

kube::codegen::gen_helpers "${SCRIPT_ROOT}/pkg/apis"

kube::codegen::gen_client \
    --with-watch \
    --output-dir "${SCRIPT_ROOT}/pkg/generated" \
    --output-pkg "${THIS_PKG}/pkg/generated" \
    "${SCRIPT_ROOT}/pkg/apis"
```

```sh
git clone --depth 1 --branch v0.35.0 https://github.com/kubernetes/code-generator ~/src/code-generator
cd ~/src/k8s-academy/build/04-operator-clientgo
bash hack/update-codegen.sh && go build ./...
```

:white_check_mark: **Expect:**

- `pkg/generated/` holds three trees: `clientset/versioned/`, `listers/` and `informers/externalversions/`.
- `zz_generated.deepcopy.go` appears **beside your types**, not under `pkg/generated/`.
- `go build ./...` succeeds.

**Why the deepcopy file matters:** it surprises people by being necessary. `runtime.Object` requires `DeepCopyObject()`. Without it your type can't go into a scheme, a cache or a watch, so the informer machinery is unavailable to a type you could otherwise happily marshal.

:warning: **If there's no `listers/` or `informers/`**, you left out `--with-watch`. Without it, `gen_client` writes only the clientset.

### 3. Apply the CRD and check the status subresource

```sh
kubectl apply -f config/crd.yaml
kubectl get --raw /apis/academy.k3ii.dev/v1alpha1 | jq '.resources[].name'
```

:white_check_mark: **Expect:** `"ensembles"` and `"ensembles/status"`. The subresource is a separate entry in that list.

:warning: **If `ensembles/status` is missing**, the CRD lacks `subresources: {status: {}}`. Every status write you make later will then bump `metadata.generation`, which is the bug [lab 16](16-envtest-is-a-real-apiserver.md) asserts against.

### 4. Find what you'd have had to write by hand

Answer from the generated tree, not from documentation: **which generated package would you have to hand-write to make a typed `Get` work, and which to make an informer work?** Name the file in each.

:white_check_mark: **Expect:** two file paths under `pkg/generated/`, written down.

## Takeaway

> Four tags on one Go type decide whether you get a typed client, a status client, a cache-able object and the right API group.

## Write down

- [ ] The four-tag table from step 1, with what actually happened.
- [ ] A first version of the mapping table that [the diff](33-the-diff.md) will finish: *generated file → what it replaces → who writes it in the `kubebuilder` version*. The third column stays empty until [lab 31](31-scaffold-the-same-operator.md).

??? question "Check yourself"
    Which generated files would you hand-write for a typed `Get`, and for an informer?

    ??? success "Answer"
        A typed `Get` needs `clientset/versioned/typed/academy/v1alpha1/ensemble.go` (with its group client beside it). An informer needs `informers/externalversions/academy/v1alpha1/ensemble.go` and, for the lister it hands out, `listers/academy/v1alpha1/ensemble.go`. Both also need `zz_generated.deepcopy.go`.

## Clean up

Nothing to delete. **Keep the CRD installed**: everything from here needs it. The topology stays up.

??? info "Resource notes"
    Generation compiles the generators plus your package. That's well under [the 564 MiB the strand measured](../../strands/build-mechanics.md#measurements) for this artifact's shape. `forge` stays at 1536MB for this phase.
