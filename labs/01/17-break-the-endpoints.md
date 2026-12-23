<a id="break-the-endpoints"></a>
# Chaos drill 1.C2 — an empty endpoint list, diagnosed from describe alone

!!! abstract "At a glance"
    **You will learn:** endpoints are reconciled from pod readiness, not configured. You prove it by deleting one endpoint list and breaking another. Then you diagnose the break from `kubectl describe` output alone, in under two minutes.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up, with `deploy/web` and the `web` Service. [Lab 15](15-endpointslice-drains.md) showed how readiness reaches the slice.

## Why this matters

"The Service returns nothing" is one of the most common tickets you'll get. The fix is usually a comparison you can make from `describe` alone, if you know where to look. You run this drill [by hand](../../strands/chaos.md#principle). [Module 1.4 asks for the diagnosis from `describe` alone](../../phases/01-operate-shallow.md#m1-4).

## Steps

### 1. Delete the EndpointSlice and start a clock

Predict first: does the slice come back? With the same name? What recreates it?

```sh
kubectl delete endpointslice -l kubernetes.io/service-name=web
kubectl get endpointslices -l kubernetes.io/service-name=web -w
```

To see who acted, check the controller-manager's log:

```sh
kubectl -n kube-system logs -l component=kube-controller-manager --tail=100 | grep -i endpoint
```

:white_check_mark: **Expect:** the endpointslice controller recreates the slice in under one second, with a new random suffix.

**Why:** nothing about that object is authored. It's derived state, and deleting derived state is a no-op with extra steps.

### 2. Break the Service's selector

Change the selector to a label no pod carries. One character is enough:

```sh
kubectl patch svc web -p '{"spec":{"selector":{"app":"wbe"}}}'
```

:white_check_mark: **Expect:** the patch succeeds, and every pod stays healthy.

### 3. Diagnose it as though you didn't cause it

The rules are strict. Use `kubectl describe` only. No `get -o yaml`, no editor, and no looking at the patch you just ran. Time yourself.

The path is `describe svc`, then the line that gives it away, then `describe pod`, then a comparison:

```sh
kubectl describe svc web    # Endpoints: <none> is the whole tell
```

:white_check_mark: **Expect:** `Endpoints: <none>` on a Service whose pods are all healthy.

**Why:** the fix is a comparison of two label maps, and `describe` shows you both on adjacent screens.

### 4. Write a triage order and test it against four causes

Write your general triage order for "Service returns nothing" as a numbered list. Then test it against **four** causes, restoring the state between each one:

- the selector typo
- a pod that is `Running` but unready
- a numeric `targetPort` that nothing in the container listens on (for example `8080`, when nginx listens on `80`)
- a Service in the wrong namespace

:white_check_mark: **Expect:** your list finds some causes and misses at least one.

### 5. Look closely at the `targetPort` case

Note where the failure shows up. Then say which of the four causes `describe svc` can't detect.

:white_check_mark: **Expect:** the slice is *populated*, the connection is refused, and no Kubernetes object is unhappy.

:warning: **A *named* `targetPort` behaves differently.** If the name matches no declared container port, the controller leaves the pod out, and the slice is empty instead.

**Why:** the controller only checks that the pod is ready, not that anything listens on the port. This is the case that defeats the triage list. Finding which cause your own list misses is worth more than the list itself.

## Takeaway

> Endpoints are derived from selectors and readiness. When they're empty, compare the Service's selector with the pods' labels.

## Write down

- [ ] Your triage order.
- [ ] The four causes, with the command that identifies each one.
- [ ] How long step 3 took you.

## Clean up

Restore the Service's selector and `targetPort`, and check that the slice fills again. The topology stays up.
