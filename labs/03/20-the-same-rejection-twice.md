<a id="the-same-rejection-twice"></a>
# Identical semantics, two failure surfaces

!!! abstract "At a glance"
    **You will learn:** the CEL policy and the webhook reject exactly the same Pods with exactly the same rule. They differ in four ways you can measure: the latency added to an admitted request, what happens when the enforcer is unavailable, when a mistake in the rule is caught, and what happens if you delete the enforcer while it's enforcing.

    **Before you start:** [the policy](16-a-policy-with-no-webhook.md) and [the webhook](18-the-webhook-the-apiserver-dials.md), built with the identical rule for this comparison. You need [`pair`](../../strands/lab-topologies.md#pair), continued from [the SAN drill](19-change-one-san.md), with the `go run` webhook up.

## Why this matters

This is [module 3.2's contrast](../../phases/03-api-machinery.md#m3-2). It runs here because it needs both halves to exist. Holding the rule fixed means every difference you measure comes from the mechanism, not the logic.

## Setup

### 1. Put the policy on `pair`, in its own namespace

Re-apply the policy from [lab 16](16-a-policy-with-no-webhook.md) onto `pair`. Bind it only to a second namespace, so the two enforcers never act on the same Pod:

```sh
kubectl create namespace policy-only
kubectl label namespace policy-only academy=no
```

Change the binding's `matchResources` to select that namespace:

```yaml
spec:
  policyName: require-memory-limit
  validationActions: [Deny]
  matchResources:
    namespaceSelector:
      matchLabels: {academy: "no"}
```

:white_check_mark: **Expect:** the namespace, the policy and the binding are accepted. The webhook already matches `academy=yes`. Two namespaces, one rule, two mechanisms.

## Steps

### 1. Confirm both reject

```sh
for ns in tenant policy-only; do
  kubectl -n $ns run nolimit --image=busybox --restart=Never
done
```

:white_check_mark: **Expect:** two refusals. `tenant` names the webhook, and `policy-only` names the policy and binding.

### 2. Measure latency

Time twenty *admitted* creates in each namespace. The interesting number is the cost to requests that pass, not to requests that fail:

```sh
for ns in tenant policy-only; do
  echo -n "$ns "
  /usr/bin/time -f %e bash -c "for i in \$(seq 20); do
    kubectl -n $ns run ok\$i --image=busybox --restart=Never \
      --overrides='{\"spec\":{\"containers\":[{\"name\":\"ok\$i\",\"image\":\"busybox\",\"resources\":{\"limits\":{\"memory\":\"32Mi\"}}}]}}' >/dev/null
  done"
done
kubectl get --raw /metrics | grep -E 'apiserver_admission_webhook_admission_duration_seconds_sum|apiserver_validating_admission_policy'
```

:white_check_mark: **Expect:** the webhook adds a network round trip to every matching request, and you can measure it in the loop even on a quiet lab bridge. The policy's cost is a CEL evaluation that never leaves the process.

:warning: **If the two namespaces come out within noise of each other**, `kubectl`'s own startup is swamping the number. Drive the loop with `kubectl create --raw`, or one `apply -f` of twenty documents, and say so in the write-up.

### 3. Test availability

Kill the webhook on `forge`, try both namespaces, then restart it:

```sh
pkill -f 'addr :8443'
kubectl -n tenant run afterkill --image=busybox --restart=Never 2>&1 | tail -2
kubectl -n policy-only run afterkill --image=busybox --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"afterkill","image":"busybox","resources":{"limits":{"memory":"32Mi"}}}]}}'
cd ~/k8s-academy/build/03-validating-webhook
go run . --tls-cert ~/webhook-pki/tls.crt --tls-key ~/webhook-pki/tls.key --addr :8443 &
```

:white_check_mark: **Expect:** with `failurePolicy: Fail`, *every* create in `tenant` is refused with `connection refused`. `policy-only` is unaffected, because there's nothing to be unavailable.

**Why:** the webhook tied the cluster's write availability to a process on another machine.

### 4. Find out when a mistake is caught

Put the same bug in both: a rule that references a field that doesn't exist. In the policy, edit the `expression` (as in [lab 16 step 5](16-a-policy-with-no-webhook.md)). In the webhook, edit `admit.go`. Then:

```sh
kubectl get validatingadmissionpolicy require-memory-limit -o jsonpath='{.status.typeChecking}{"\n"}' | jq .
```

:white_check_mark: **Expect:**

- The policy is **accepted** at `apply`. Within seconds, `.status.typeChecking` shows a warning naming the missing field. It's filled in by a controller in `kube-controller-manager`, which `pair` has and `forge` didn't. The next Pod in `policy-only` is refused with an evaluation error, because `failurePolicy` is `Fail`.
- The webhook's bad code isn't caught until it runs, by the *next unlucky user*.

**Why:** same bug. The policy reports it in its status as soon as you write it. The webhook only shows it in production.

Fix both before you go on.

### 5. Delete the enforcer and bring it back

Delete the `ValidatingAdmissionPolicyBinding`, then re-create it. Delete the `ValidatingWebhookConfiguration`, then re-create it. Time both round trips.

:white_check_mark: **Expect:** both deletes take effect quickly, and so does re-creating the webhook configuration.

:warning: **Don't assume either way.** The apiserver caches the webhook's TLS client and its service resolution. A change to *how the webhook is reached* isn't always as immediate as a change to what it matches. Write down what you measure.

## Takeaway

> Same rule, two mechanisms. The webhook costs a network hop on every request, takes write availability with it when it goes down, and reports a mistake only when it runs. The policy does none of that.

## Write down

- [ ] The four-row comparison with your measured numbers.
- [ ] The sentence [module 3.2 asks for](../../phases/03-api-machinery.md#m3-2): when CEL in the process beats a webhook.
- [ ] The harder second sentence: **when it doesn't.** There's a class of rule a policy can't express. Naming it is what stops this lab from arguing that webhooks are obsolete.

## Clean up

Delete all the pods in both namespaces, the `policy-only` namespace, the binding and the policy:

```sh
kubectl -n tenant delete pod --all
kubectl delete namespace policy-only
kubectl delete validatingadmissionpolicybinding require-memory-limit
kubectl delete validatingadmissionpolicy require-memory-limit
```

**Keep the webhook configuration and the `go run` process.** **The topology stays.**
