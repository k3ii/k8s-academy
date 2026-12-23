<a id="the-conversion-webhook"></a>
# The third webhook: a different request shape entirely

!!! abstract "At a glance"
    **You will build:** the phase's third webhook and third build-track artifact. It's a CRD conversion webhook in `build/03-conversion-webhook/`, attached to `widgets.academy.k3ii.dev`. It converts between `v1`'s `size` and `v2`'s `dimensions` in both directions, including the half of that mapping that can't be lossless without help.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [lab 27](27-a-two-version-crd.md), whose pruning with `conversion: None` is the problem this solves. You reuse the [`cert-manager` path from lab 22](22-the-mutating-webhook-cert-manager-signs.md) for the certificate.

## Why this matters

Admission webhooks guard writes. A conversion webhook sits on the read path too, so when it breaks, reads fail. Its request shape, its failure mode and its hot path are all different from the two webhooks you've written. Building it is how you learn those differences, not by reading about them.

## Build

```
build/03-conversion-webhook/
  go.mod
  main.go          TLS server, one route: /convert
  convert.go       v1 <-> v2, both directions
  convert_test.go  round-trip property test
```

What it must implement, and how it differs from the two admission webhooks:

1. **A different request type.** The body is an `apiextensions.k8s.io/v1` `ConversionReview`, not an `AdmissionReview`. It carries `request.objects`, which is **a list**, not one object, and `request.desiredAPIVersion`. Every object in the list must appear in `response.convertedObjects`, in order, or the response is invalid.
2. **No admit or deny.** There's no `allowed` field. The response carries `result` with a `Status`. A failure is a failure of the *read*, not a rejection of a write. [The chaos drill in lab 32](32-3c2-garbage-from-the-conversion-webhook.md) is built on exactly this difference.
3. **The mapping:** `small` ↔ 1×1, `medium` ↔ 5×5, `large` ↔ 10×10.
4. **The lossy direction, handled explicitly.** A `v2` Widget with `width: 7, height: 3` has no `v1` `size`. Choose a strategy and defend it in the write-up:
    - Round to the nearest enumerated size, and lose the exact values.
    - Stash the original `dimensions` in an annotation on the way down, and restore them on the way up.
    - Refuse the conversion.

    The second is what real CRDs do, and it's what [KEP-598's round-trip requirement](../../phases/03-api-machinery.md#m3-4) asks for. The third is honest, but produces an object nobody can store. Pick one, implement it, and say what the other two would have cost.
5. **`convert_test.go` as a property test,** not an example test. For a generated set of `v2` objects, `to_v2(to_v1(x)) == x` must hold. This is the only place in the phase where a test is a real specification, so write it that way.

Issue a serving certificate for `academy-converter.academy-build.svc` with `cert-manager`, as in lab 22. Then attach the webhook to the CRD. The `caBundle` comes from the `cert-manager.io/inject-ca-from` annotation, this time on the **CRD**:

```yaml
spec:
  conversion:
    strategy: Webhook
    webhook:
      conversionReviewVersions: ["v1"]
      clientConfig:
        service:
          name: academy-converter
          namespace: academy-build
          path: /convert
          port: 443
```

:white_check_mark: **Expect:** `kubectl get crd widgets.academy.k3ii.dev -o jsonpath='{.spec.conversion.webhook.clientConfig.caBundle}'` is non-empty within seconds.

## Gate

[Tier 2](../../strands/build-mechanics.md#gates), plus the property test. The property test is real evidence, but it's *your* test, so it's [not the gate](../../strands/build-mechanics.md#gates). The claim to write:

> "A conversion webhook is invoked on ⟨which operations⟩ and not on ⟨which⟩, cited to ⟨`file:function`⟩ in `apiextensions-apiserver`."

The surprising half of the answer is what makes it worth claiming. Find out whether a *write in the storage version* calls it at all.

## Steps

### 1. Read a `v1` Widget as `v2`, and back

Create a `v1` Widget with `size: large` in `tenant`, then read it both ways:

```sh
kubectl -n tenant get widgets.v2.academy.k3ii.dev -o yaml
kubectl -n tenant get widgets.v1.academy.k3ii.dev -o yaml
```

:white_check_mark: **Expect:** as `v2` it has `dimensions: {width: 10, height: 10}` and no `size`. As `v1` it has `size: large`. The pruning from [lab 27](27-a-two-version-crd.md) is gone.

### 2. Watch a list arrive as one request

Create a few more Widgets, then list them through `v2` while watching the webhook's log:

```sh
kubectl -n tenant get widgets.v2.academy.k3ii.dev
kubectl -n academy-build logs deploy/academy-converter --tail=5
```

:white_check_mark: **Expect:** one `ConversionReview` for the whole list, with one entry per object.

**Why:** a `kubectl get widgets` across a hundred objects is one review with a hundred entries. Your handler's loop is a hot path in a way an admission handler's isn't. The apiserver only sends objects that aren't already in the desired version, so a `v1` list sends nothing.

The webhook is also called when the apiserver itself reads Widgets, not only on your requests. That's why a broken conversion webhook takes down more than `kubectl get`, and why [the drill](32-3c2-garbage-from-the-conversion-webhook.md) is scoped the way it is.

:warning: **If you get a count mismatch** (`conversion webhook for ... returned 1 objects, expected 3`), your handler returned one converted object for a list. That's the likeliest bug, and at least the message is clear.

:warning: **If you get `must have the same name`** (or namespace, or UID), your handler builds a fresh object instead of editing the one it was given. The apiserver checks that each converted object keeps its identity. It then copies the rest of `metadata` back from the original, so `resourceVersion` can't be lost this way. Labels and annotations are the exception: those are taken from **your** response. If your handler drops annotations, they're silently lost, and so is anything you stashed in them.

## Takeaway

> A conversion webhook converts lists, fails reads rather than writes, and must keep each object's identity. Only labels and annotations of its metadata are its to change.

## Write down

- [ ] The lossy-direction strategy, and its defence.
- [ ] The citation, with the operations answer.
- [ ] The property test's failure output the first time it failed. It will fail.

## Clean up

```sh
kubectl -n tenant delete widgets.academy.k3ii.dev --all
```

**Keep the webhook and the CRD.** [The round trip in lab 29](29-a-round-trip-that-loses-nothing.md) is next, and [the drill](32-3c2-garbage-from-the-conversion-webhook.md) breaks this same webhook. The topology stays up.

??? info "Resource notes"
    A third small Go Deployment in `academy-build`. Same shape and same sizing rule as [the others](../../strands/build-mechanics.md#sizing). No change to the phase's arithmetic.
