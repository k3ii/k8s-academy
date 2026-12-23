<a id="helm-upgrade-and-release-state"></a>
# Find the release on the cluster and read it

!!! abstract "At a glance"
    **You will learn:** a Helm release is a Secret, and you can decode it by hand. `helm upgrade` diffs three inputs, and one of them is *not* in that Secret. You'll name all three and show each one changing the outcome.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, with release `t` from [lab 19](19-author-a-helm-chart.md).

## Why this matters

Helm keeps no database of its own. Its whole memory is one Secret per revision, in the release's namespace. Knowing what's in that Secret, and what isn't, explains every Helm surprise you'll meet. [The ecosystem section](../../phases/01-operate-shallow.md#ecosystem) says why this matters four phases from now. [Lab 21](21-helm-does-not-reconcile.md) builds on it.

## Steps

### 1. Find the release without asking Helm

```sh
kubectl get secrets --field-selector type=helm.sh/release.v1
```

Note how the name is built, and note the `version` label. Then run `helm upgrade t build/01-chart` once and list the Secrets again.

:white_check_mark: **Expect:** one *more* Secret appears, with the next `version` number. Lab 19's upgrade already made `v2`, so this one is `v3`. The older Secrets are not edited.

### 2. Decode one Secret by hand

It's base64, twice, then gzip:

```sh
kubectl get secret sh.helm.release.v1.t.v1 -o jsonpath='{.data.release}' \
  | base64 -d | base64 -d | gunzip | jq 'keys'
```

:white_check_mark: **Expect:** gzipped JSON that holds the chart, the values and the rendered manifest. Two of the top-level keys are the entire rollback mechanism. Say which two.

### 3. Upgrade, then roll back

Run `helm upgrade` with a changed value, then `helm rollback`. Count the Secrets after each.

:white_check_mark: **Expect:** the rollback creates a *new* revision. It doesn't delete one.

**Why:** say in one line why this is the only safe choice.

### 4. Add a field Helm never set

Edit the live Deployment by hand and add an annotation Helm has never heard of. Then run `helm upgrade` with an unrelated value change. Predict first: does your annotation survive?

:white_check_mark: **Expect:** it survives. It's in neither manifest, and Helm has no opinion about fields it never set.

### 5. Change a field the chart does set

This is the case that catches everyone. Change `replicas` with `kubectl scale`, then upgrade with no changes at all:

```sh
helm upgrade t build/01-chart
```

Predict first, then check.

:white_check_mark: **Expect:** your `kubectl scale` does **not** survive.

**Why:** `replicas` is in both the old and the new manifest. Helm 3 diffs the new manifest against live state, finds `replicas` different, and patches it back to the chart's value.

:warning: **On Helm 4 with server-side apply** (a release installed without `--server-side=false`), the same upgrade fails with a field-manager conflict on `.spec.replicas`. `kubectl scale` now owns that field, and Helm won't take it back unless you pass `--force-conflicts`. Same question, different referee: the API server's field ownership, not Helm's diff.

### 6. Delete an old revision, then roll back to it

Delete the release Secret for an old revision. Then try `helm rollback` to that revision.

:white_check_mark: **Expect:** the rollback can't find it. The Secret was the only record of that revision.

## Takeaway

> `helm upgrade` merges three inputs: **the old rendered manifest** (from the Secret), **the new rendered manifest**, and **live cluster state**. Only the first two are in Helm's storage, which is why the third is where the surprises live.

This is not "Helm reconciles". It's a three-way merge of two documents against reality, computed once, on demand. Helm 4's server-side apply moves the merge into the API server, but it still runs only when you run Helm.

## Write down

- [ ] Where Helm stores a release. [The checklist asks for exactly this](../../phases/01-operate-shallow.md#checklist).
- [ ] The three inputs that `helm upgrade` diffs.

## Clean up

Keep the release. [Lab 21](21-helm-does-not-reconcile.md) breaks it on purpose. The topology stays.
