<a id="a-round-trip-that-loses-nothing"></a>
# Prove the round trip, then break it on purpose

!!! abstract "At a glance"
    **You will learn:** a Widget written as `v2`, stored as `v1` and read back as `v2` has exactly the `spec` you sent, for every input your webhook accepts. Then a one-line change to the conversion makes that false, and no error message anywhere reports it.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [lab 28](28-the-conversion-webhook.md). This lab tests that lab's lossy-direction strategy.

## Why this matters

The apiserver assumes conversion is total and lossless, and nothing checks it. A conversion webhook is the only authority on its own correctness. [KEP-598's requirement](../../phases/03-api-machinery.md#m3-4) defines precisely what "loses nothing" means. Here you see what it costs when that fails: silent data loss, only on writes, that outlives the bug.

## Steps

### 1. Write four Widgets at the edges of your mapping

An exact match (`10x10`), a non-match (`7x3`), the smallest legal (`1x1`), and one far from any enum value (`400x1`). Keep each input as a JSON file, so you can diff against it later:

```sh
mk() { cat > /tmp/rt-$1.in <<EOF
{"apiVersion":"academy.k3ii.dev/v2","kind":"Widget","metadata":{"name":"$1","namespace":"tenant"},"spec":{"dimensions":{"width":$2,"height":$3}}}
EOF
kubectl apply -f /tmp/rt-$1.in; }
mk exact 10 10; mk odd 7 3; mk tiny 1 1; mk wide 400 1
```

:white_check_mark: **Expect:** four Widgets created.

### 2. Read each back as `v2` and diff `spec`

```sh
rt() { for w in exact odd tiny wide; do
  kubectl -n tenant get widgets.v2.academy.k3ii.dev $w -o json \
    | jq -S '.spec' > /tmp/rt-$w.out
  jq -S '.spec' /tmp/rt-$w.in > /tmp/rt-$w.want
  diff /tmp/rt-$w.want /tmp/rt-$w.out >/dev/null && echo "$w OK" || echo "$w LOST DATA"
done; }
rt
```

:white_check_mark: **Expect:** four `OK`.

### 3. Break the v2→v1 direction

In `convert.go`, in the **v2→v1** direction only, drop whatever carries the extra information: the annotation, or the rounding tolerance. Rebuild, push, and `kubectl -n academy-build rollout restart deploy/academy-converter`. Then run the check again:

```sh
rt
```

:white_check_mark: **Expect:** still four `OK`.

**Why:** a read only runs **v1→v2**, and that direction is unchanged. The stored objects still carry what you stashed when they were written. The bug is in the code, but none of the data has been through it yet.

### 4. Write through `v2`, then check again

Any write through `v2` runs the broken direction. Touch all four:

```sh
kubectl -n tenant annotate widgets.v2.academy.k3ii.dev --all rewrite=1 --overwrite
rt
```

:white_check_mark: **Expect:** `exact` and `tiny` still pass, because they land on enum values. `odd` and `wide` show `LOST DATA`: they come back as whatever your rounding produces, such as `10x10`.

**Why:** the update read each object, converted it to `v2`, applied your annotation, then converted it back to `v1` with the broken code, and stored the result. The extra information was discarded *on the way into etcd*.

### 5. Look for a complaint

This is the part that matters:

```sh
kubectl -n tenant get events --field-selector involvedObject.kind=Widget
kubectl get crd widgets.academy.k3ii.dev -o jsonpath='{.status.conditions}' | jq
kubectl -n academy-build logs deploy/academy-converter --tail=50
kubectl -n tenant get widgets.v1.academy.k3ii.dev -o yaml    # what is actually stored
kubectl -n tenant get widgets.v2.academy.k3ii.dev -o yaml    # what you are shown
```

:white_check_mark: **Expect:** **no event, no condition, no error log, no non-zero exit anywhere.** The `v1` output is the truth. The `v2` output is a rendering of it, and for `odd` and `wide` the extra information is gone from both.

### 6. Try to recover

Restore `convert.go`, rebuild and redeploy. Run `rt` again. Then re-apply the original manifests and run it once more:

```sh
rt
for w in exact odd tiny wide; do kubectl apply -f /tmp/rt-$w.in; done
rt
```

:white_check_mark: **Expect:** after the fix alone, `odd` and `wide` still show `LOST DATA`. After re-applying the manifests, all four are `OK`.

**Why:** the damage isn't in the *reading*. Every object written while the broken code was deployed was stored with its extra information already discarded. Fixing the code doesn't bring that back. Re-applying the original manifests does, which makes this recoverable here, and unrecoverable in a system where the manifests aren't the source of truth.

## Takeaway

> A lossy conversion bug damages data only when it's written, says nothing when it does, and survives being fixed. Only a round-trip test catches it.

## Write down

- [ ] The four diff results: before the break, after it, after the write, after the fix, after re-applying.
- [ ] The empty search for a complaint in step 5. List what you checked, because the negative result is the finding.
- [ ] One sentence on what a real system would need to detect this. The answer is a round-trip test in CI, which is why [the property test](28-the-conversion-webhook.md) is where it is.

## Clean up

1. Make sure `convert.go` is restored, rebuilt and redeployed, and re-verify the four with `rt`.
2. Delete the Widgets and the temp files:

```sh
kubectl -n tenant delete widgets.academy.k3ii.dev --all
rm -f /tmp/rt-*
```

**Keep the CRD and the webhook.** [Lab 30](30-how-a-crd-gets-its-storage.md) reads the code path all of this ran through. The topology stays up.
