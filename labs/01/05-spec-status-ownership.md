<a id="spec-status-ownership"></a>
# Who writes each half of an object

!!! abstract "At a glance"
    **You will learn:** for any of five objects, which half is `spec` and which is `status`, and **which component writes each half**, without looking it up. The pattern is so uniform that the exceptions are the interesting part.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up. Read two sections of [module 1.2's reading](../../phases/01-operate-shallow.md#m1-2) first: *Spec and Status*, and *Typical status properties / Conditions*. This lab checks the convention. It isn't a way to discover it.

    **Keep it running:** labs 6 and 7 edit the objects you create here.

## Why this matters

Every object you'll meet splits into what you want (`spec`) and what is true (`status`). Different components write each half, and the API enforces that split. Once you can name the writer of each half, controllers stop being a vague idea. They become a specific program writing a specific field.

## Steps

### 1. Create one of each object

Make a namespace called `objectmodel` with a Pod, a Deployment named `web`, a Service and a ConfigMap named `settings`. Later labs use those two names. You already have the Node.

```sh
kubectl create namespace objectmodel
kubectl -n objectmodel run solo --image=nginx
kubectl -n objectmodel create deployment web --image=nginx
kubectl -n objectmodel expose deployment web --port=80
kubectl -n objectmodel create configmap settings --from-literal=k=v
```

:white_check_mark: **Expect:** `kubectl -n objectmodel get all,cm` lists all four.

### 2. Print the two halves separately

For each object, print `spec` and `status` on their own. For the Deployment:

```sh
kubectl -n objectmodel get deploy/web -o jsonpath='{.spec}'   | jq
kubectl -n objectmodel get deploy/web -o jsonpath='{.status}' | jq
```

:white_check_mark: **Expect:** ConfigMap has no `status` at all.

**Why:** the split is about *reconciliation*, not tidiness. Nothing reconciles a ConfigMap, so nothing has anything to report.

### 3. Fill in the ownership table

Five rows: **object · who writes `spec` · who writes `status`**. Be specific. "A controller" isn't an answer. Name it: the deployment controller in `kube-controller-manager`, the kubelet, the endpoints controller, or the scheduler.

### 4. Find the two exceptions

Two of the five objects break the pattern. Find them by asking the API, not by guessing:

```sh
kubectl api-resources -o wide | grep -E '^(configmaps|nodes|pods|services|deployments) '
kubectl explain configmap.status
```

:white_check_mark: **Expect:**

- ConfigMap: no `status` field exists.
- Pod: the *scheduler* writes `spec.nodeName`, not you, even though the field lives in the spec.

**Why:** that one field is the whole output of [Phase 5](../../phases/05-scheduler.md). Notice now that scheduling is a spec write, not a status write. It saves you an argument later.

### 5. Compare two `conditions` lists

Look at `status` for the Deployment and for the Pod. Both carry a `conditions` list.

:white_check_mark: **Expect:** each condition has `type`, `status`, `reason`, `message` and `lastTransitionTime`. Check that against what the conventions say a condition must have.

### 6. Ask about subresources

Subresources make the ownership split enforceable, not just a convention:

```sh
kubectl get --raw /apis/apps/v1 | jq '.resources[] | select(.name|test("deployments"))'
```

:white_check_mark: **Expect:** three entries come back for one kind. Name them, and say which one a controller would PATCH.

## Takeaway

> The spec/status split is about reconciliation, not tidiness. An object nothing reconciles has no status.

## Write down

[The checklist](../../phases/01-operate-shallow.md#checklist) asks for this table.

- [ ] The five-row ownership table.
- [ ] One sentence on each of the two exceptions.

## Clean up

Leave the `objectmodel` namespace in place. [Lab 6](06-resourceversion-moves.md) edits these same objects. **Keep the topology up.**
