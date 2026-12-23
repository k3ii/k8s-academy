<a id="matchconditions-stop-the-call"></a>
# Narrowing that happens before the network call, not after it

!!! abstract "At a glance"
    **You will learn:** `rules` and `namespaceSelector` decide whether the apiserver *dials* your webhook. `matchConditions` also decides that, by evaluating CEL against the request first. A request a condition excludes is never sent, so your process never logs it. A webhook that filters internally can't say that, and the difference shows up in your own log.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [lab 23](23-reinvocation-observed.md). You use [the request log](18-the-webhook-the-apiserver-dials.md) built into both webhooks, and the CEL from [lab 16](16-a-policy-with-no-webhook.md).

## Why this matters

Every request your webhook receives is a network round trip, and a chance for your webhook's outage to become the cluster's outage. [Module 3.2's blast-radius reading](../../phases/03-api-machinery.md#m3-2) said so in the abstract. This lab measures it. It also shows that the CEL itself can block requests, and it puts the exclusion that keeps your webhook recoverable in place before [the chaos drill](26-3c1-corrupt-a-cabundle.md) needs it.

## Steps

### 1. Measure the baseline

Remove the `namespaceSelector` from the validating webhook `academy-memlimit`, so it matches every namespace. Then count what arrives during ordinary cluster activity:

```sh
kubectl -n academy-build logs deploy/academy-webhook --since=1m | wc -l
kubectl -n kube-system rollout restart daemonset kube-proxy
sleep 30
kubectl -n academy-build logs deploy/academy-webhook --since=1m | grep -c 'namespace=kube-system'
```

:white_check_mark: **Expect:** a non-zero count of `kube-system` requests. Your webhook was dialled for every `kube-proxy` pod the DaemonSet controller created.

:warning: **If `academy-mutator` doesn't match `kube-system`,** the new `kube-proxy` pods have no memory limit and your webhook refuses them. `kubectl -n kube-system get ds kube-proxy` shows fewer ready than desired. Don't wait: go straight to step 2. The DaemonSet controller retries, and the conditions let its pods through.

### 2. Exclude the cluster's own identities

Add these `matchConditions` to the webhook. Nearly every production webhook ends up needing this exclusion:

```yaml
matchConditions:
  - name: exclude-system-identities
    expression: >-
      !(request.userInfo.username.startsWith('system:serviceaccount:kube-system:'))
  - name: exclude-node-identities
    expression: >-
      !('system:nodes' in request.userInfo.groups)
```

```sh
kubectl get validatingwebhookconfiguration academy-memlimit \
  -o jsonpath='{.webhooks[0].matchConditions}' | jq .
```

:white_check_mark: **Expect:** the two conditions, as you wrote them. Every condition must be true for the webhook to be called.

### 3. Repeat the activity and count again

Run step 1's commands again, exactly.

:white_check_mark: **Expect:** the `kube-system` count drops to zero, and it drops **in your log**, not only in the outcome.

**Why:** that's the whole claim. The requests never arrived. They weren't decoded, cost no round trip, and couldn't have been affected by your process being down. On kubeadm, the controller-manager uses a separate service account per controller (`--use-service-account-credentials=true`), so pods the DaemonSet and ReplicaSet controllers create come from `system:serviceaccount:kube-system:*`. The first condition excludes all of them, in every namespace.

### 4. Break a condition on purpose

Change one condition so it references `request.userInfo.uid` in a way that can fail to evaluate, and apply it. Then create a pod in `tenant`:

```sh
kubectl get --raw /metrics | grep -E 'apiserver_admission_match_condition' | head
```

:white_check_mark: **Expect:** the pod is **refused** with an error about the match condition, not by your webhook's logic. `apiserver_admission_match_condition_evaluation_errors_total` goes up.

**Why:** a condition that errors is governed by `failurePolicy`. With `Fail`, an expression that throws on some requests **blocks those requests**, and the webhook is never called. With `Ignore`, the webhook is skipped instead. One rule overrides both: if any *other* condition is false, the webhook is simply skipped, error or not. A CEL typo is an outage vector, and this is the cheapest place to find that out.

Put the condition back once you've seen it.

### 5. Make your own webhook recoverable

Add a third condition that excludes the `academy-build` namespace:

```yaml
  - name: exclude-academy-build
    expression: request.namespace != 'academy-build'
```

Then, with the webhook still at `failurePolicy: Fail`, delete the webhook's Deployment and recreate it.

:white_check_mark: **Expect:** the Deployment comes back and its pods are created, even though the webhook is down while that happens.

**Why:** this is the recovery rehearsal. Without the exclusion you'd be relying on `namespaceSelector`. If neither existed, you'd have built the wedge the chaos drill is about. Doing it in this order means you meet the escape hatch before you need it, which is [what the phase file insists on](../../phases/03-api-machinery.md#chaos). Note that step 2's first condition already lets controller-created pods through on kubeadm. The namespace exclusion is what still protects you when someone removes that condition, or creates a pod in `academy-build` directly.

## Takeaway

> `matchConditions` stop the call before it is made. A condition that errors falls under `failurePolicy`, so CEL in a webhook configuration can block requests on its own.

## Write down

- [ ] The two counts, before and after.
- [ ] The exact CEL expressions.
- [ ] The error metric name.
- [ ] **The exclusion that makes your own webhook recoverable.** Be able to recite this one. [The drill](26-3c1-corrupt-a-cabundle.md) is two labs away, and it removes it on purpose.

??? question "Check yourself"
    One condition is false and another throws an error, with `failurePolicy: Fail`. Is the request rejected?

    ??? success "Answer"
        No. A false condition wins: the webhook is skipped and the request goes on. The error only rejects the request when no condition is false.

## Clean up

Restore the `namespaceSelector` to `academy: "yes"`. Keep the two working `matchConditions` and the `academy-build` exclusion. Delete any pods you created. The topology stays up.
