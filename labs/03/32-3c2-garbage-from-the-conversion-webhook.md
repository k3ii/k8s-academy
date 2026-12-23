<a id="3c2-garbage-from-the-conversion-webhook"></a>
# 3.C2 — every read of one resource type fails

!!! abstract "At a glance"
    **You will learn:** a conversion webhook that returns malformed objects breaks *reads*, not writes. The failure is limited to one CRD and touches nothing else in the cluster. The repair is available because the broken path isn't on the way to fixing it, which is exactly what [3.C1 in lab 26](26-3c1-corrupt-a-cabundle.md) lacked.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [lab 31](31-an-apiservice-routes-out-of-process.md), with [the conversion webhook from lab 28](28-the-conversion-webhook.md) running. This drill is the deliberate contrast to 3.C1.

## Why this matters

[The drill's framing in the phase file](../../phases/03-api-machinery.md#chaos) asks how far one broken extension reaches. 3.C1 showed a webhook blocking its own repair. This one shows a failure that stays in its lane, and the exact property that keeps it there. The truth also turns out narrower than "every read fails", and the narrower version is the useful one.

## Setup

### 1. Write the escape hatch down first, as always

Establish and record the two exits before breaking anything:

1. Take the webhook off the path entirely. The `webhook` block must be removed in the same patch: the apiserver rejects a CRD whose strategy is `None` but which still has webhook settings.

    ```sh
    kubectl patch crd widgets.academy.k3ii.dev --type=merge \
      -p '{"spec":{"conversion":{"strategy":"None","webhook":null}}}'
    ```

2. Roll the Deployment back: `kubectl -n academy-build rollout undo deploy/academy-converter`.

Verify exit 1 **now**, while everything works. Then put the webhook back. `cert-manager` re-injects the `caBundle` within seconds:

```sh
kubectl patch crd widgets.academy.k3ii.dev --type=merge -p '{"spec":{"conversion":{"strategy":"Webhook","webhook":{"conversionReviewVersions":["v1"],"clientConfig":{"service":{"name":"academy-converter","namespace":"academy-build","path":"/convert","port":443}}}}}}'
kubectl get crd widgets.academy.k3ii.dev -o jsonpath='{.spec.conversion.webhook.clientConfig.caBundle}' | head -c 40; echo
```

:white_check_mark: **Expect:** both patches are accepted, and the `caBundle` is back.

### 2. Populate

Create ten Widgets through `v1` and ten through `v2`. Confirm all twenty read cleanly through both versions.

:white_check_mark: **Expect:** twenty Widgets, all stored as `v1`.

## Steps

### 1. Break the handler

Pick **one** break and note which. They fail differently, and choosing is part of the drill:

| Break | One-line change |
|---|---|
| Wrong count | return `convertedObjects` with the last element dropped |
| Wrong kind | set `kind: Gadget` on every converted object |
| Dropped metadata | return the converted `spec` on a fresh object with empty `metadata` |
| Invalid JSON | write a trailing `}` into the response body |

Rebuild, push, `kubectl -n academy-build rollout restart deploy/academy-converter`, and wait for it to be `Available`.

:white_check_mark: **Expect:** the new pod is running. Nothing has failed yet.

### 2. Read, then read wider

Note the first command in this list that fails:

```sh
kubectl -n tenant get widgets.v2.academy.k3ii.dev
kubectl -n tenant get widgets.v1.academy.k3ii.dev    # the storage version
kubectl -n tenant get widget one-name -o yaml
kubectl get widgets -A
kubectl get pods -A
kubectl get all -n tenant
```

:white_check_mark: **Expect:**

- Reads through `v2` fail, including the plain `widget` and `widgets` forms, because those mean `v2`, the newest version. The error depends on your break: `returned 19 objects, expected 20` for the count, `invalid kind` for `Gadget`, `must have the same name` (or `missing metadata`) for the metadata, or `conversion webhook for ... failed` for invalid JSON.
- Reads through `v1` **succeed, whichever break you chose.**
- `kubectl get pods -A` and `kubectl get all -n tenant` keep working.

**Why:** the apiserver only sends the webhook objects that aren't already in the requested version. Every Widget is stored as `v1`, so a `v1` read never calls the webhook. The drill's title says "every read" fails. The truth is narrower and more useful.

Compare with [step 4 of lab 31](31-an-apiservice-routes-out-of-process.md), where one broken component *did* break unrelated discovery. An `APIService` takes part in discovery, and a CRD's conversion doesn't. Two extension mechanisms, two blast radii.

### 3. Write

Predict first: does creating a **new** `v1` Widget succeed? Then try one through `v1` and one through `v2`.

:white_check_mark: **Expect:** the `v1` create succeeds. The `v2` create fails.

**Why:** a `v1` object needs no conversion on its way to `v1` storage. A `v2` object must be converted to `v1` before it can be stored, and that's the broken path.

### 4. Delete one

Predict first. Then delete one Widget through the default version, and check the result through `v1`:

```sh
kubectl -n tenant delete widget one-name; echo "exit=$?"
kubectl -n tenant get widgets.v1.academy.k3ii.dev one-name
```

:white_check_mark: **Expect:** record what the delete printed, and whether the object is actually gone. Don't trust the exit code either way. A delete through `v1` (`widgets.v1.academy.k3ii.dev`) never needs the webhook.

### 5. Find the blast radius from the apiserver's side

On `.130`:

```sh
ssh zain@10.10.10.130 'sudo crictl logs $(sudo crictl ps -q --name kube-apiserver) 2>&1 | tail -60'
kubectl get --raw /metrics | grep -E 'apiserver_request_total\{.*widgets' | head
kubectl get --raw /metrics | grep conversion_webhook
```

:white_check_mark: **Expect:** errors only for `widgets`. The conversion metrics (`apiserver_conversion_webhook_request_total` and `apiserver_conversion_webhook_duration_seconds`) show failed requests.

:warning: **If `grep apiextensions` finds nothing,** that's expected. The conversion metrics aren't named after the package.

### 6. Repair, then generalise

Repair with exit 2:

```sh
kubectl -n academy-build rollout undo deploy/academy-converter
kubectl -n academy-build rollout status deploy/academy-converter
kubectl -n tenant get widgets.v2.academy.k3ii.dev
```

:white_check_mark: **Expect:** the rollback succeeds, and `v2` reads work again.

**Why:** `Deployment`, `ReplicaSet` and `Pod` aren't `Widget`s, so nothing on the path to the fix passes through the broken conversion. **A broken extension is survivable exactly when it doesn't sit under its own repair path.**

Then ask, separately: what would have happened if this conversion webhook had been serving the CRD that stores your `cert-manager` `Certificate` objects? That's the general form of the rule, and the answer is why [the self-exclusion from lab 24](24-matchconditions-stop-the-call.md) is a habit, not a trick.

## Takeaway

> A broken conversion webhook fails reads of one CRD through the versions that need converting, and nothing else. It's survivable because the repair doesn't go through it.

## Write down

- [ ] Which break you chose, and its exact error.
- [ ] The first command in step 2 that failed.
- [ ] The storage-version asymmetry.
- [ ] The write and delete results, against your predictions.
- [ ] One sentence stating the survivability rule.
- [ ] Whether the new error text belongs in [the running list of look-alike failures](04-mis-sign-a-client-cert.md). Decide, and say why either way.

## Clean up

1. Make sure the handler is restored and redeployed. Confirm all remaining Widgets read cleanly through both versions.
2. Remove **module 3.4's whole apparatus**: the Widgets, the `Widget` CRD, the `APIService` if it's still there, and the three webhook Deployments with their configurations.

```sh
kubectl -n tenant delete widgets.academy.k3ii.dev --all
kubectl delete crd widgets.academy.k3ii.dev
kubectl delete apiservice v1.toy.k3ii.dev --ignore-not-found
kubectl delete validatingwebhookconfiguration academy-memlimit
kubectl delete mutatingwebhookconfiguration academy-mutator
kubectl -n academy-build delete deploy academy-webhook academy-mutator academy-converter
```

**Why:** [module 3.5 in lab 33](33-overflow-the-ring.md) needs a cluster whose watch traffic is yours, not your webhooks'. The topology stays up.
