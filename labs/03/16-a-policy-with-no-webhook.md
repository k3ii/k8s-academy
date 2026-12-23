<a id="a-policy-with-no-webhook"></a>
# A rejection with no network hop in it

!!! abstract "At a glance"
    **You will build:** a `ValidatingAdmissionPolicy` and its binding that refuse Pods without a memory limit, on [your hand-started apiserver](05-hand-start-an-apiserver.md). You'll have the CEL expression that does it and the message the user sees. [Lab 20](20-the-same-rejection-twice.md) puts this policy next to a webhook doing the same job.

    **Before you start:** `forge` only, with the apiserver from lab 5 running, the audit log from [lab 6](06-a-url-becomes-a-requestinfo.md), and the `default` ServiceAccount from [lab 12](12-what-a-strategy-decides.md). No topology.

## Why this matters

A policy runs inside the apiserver as CEL. There's no process to dial and no certificate to get wrong. It also shows up in a different place from a built-in plugin, and a webhook shows up in a third place. Finding each one is half of what makes the [lab 20](20-the-same-rejection-twice.md) comparison meaningful. The reading behind it is [module 3.2's last reading pair](../../phases/03-api-machinery.md#m3-2).

## Steps

### 1. Write the policy

The rule: **no container may run without a memory limit.**

```sh
kubectl --context=admin apply -f - <<'YAML'
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicy
metadata: {name: require-memory-limit}
spec:
  failurePolicy: Fail
  matchConstraints:
    resourceRules:
      - apiGroups: [""]
        apiVersions: ["v1"]
        operations: ["CREATE", "UPDATE"]
        resources: ["pods"]
  validations:
    - expression: >-
        object.spec.containers.all(c,
          has(c.resources) && has(c.resources.limits) && has(c.resources.limits.memory))
      message: "every container needs resources.limits.memory"
      reason: Invalid
YAML
```

:white_check_mark: **Expect:** `validatingadmissionpolicy.admissionregistration.k8s.io/require-memory-limit created`.

Save this manifest and the next one to files. Lab 20 applies them again on a real cluster.

??? note "Naming the container in the message"
    `message` is a fixed string, so it can't name the offending container. The webhook in [lab 18](18-the-webhook-the-apiserver-dials.md) can. A policy can too, with a `messageExpression` (a CEL expression that returns a string) in place of `message`.

### 2. Bind it

A policy with no binding does nothing at all. That's the first thing people get wrong.

```sh
kubectl --context=admin apply -f - <<'YAML'
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicyBinding
metadata: {name: require-memory-limit}
spec:
  policyName: require-memory-limit
  validationActions: [Deny]
  matchResources:
    namespaceSelector: {}
YAML
```

:white_check_mark: **Expect:** `validatingadmissionpolicybinding.admissionregistration.k8s.io/require-memory-limit created`.

### 3. Test both directions

```sh
kubectl --context=admin run nolimit --image=busybox --restart=Never
kubectl --context=admin run withlimit --image=busybox --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"withlimit","image":"busybox","resources":{"limits":{"memory":"32Mi"}}}]}}'
```

:white_check_mark: **Expect:**

- `nolimit` is refused with your message, prefixed by the policy and binding names: `ValidatingAdmissionPolicy 'require-memory-limit' with binding 'require-memory-limit' denied request: every container needs resources.limits.memory`.
- `withlimit` is created.

### 4. Change the consequence, not the rule

Edit the binding to `validationActions: [Warn, Audit]` and run the first command again. Then look at the audit log and the metrics:

```sh
kubectl --context=admin run nolimit --image=busybox --restart=Never
jq -r 'select(.annotations["validation.policy.admission.k8s.io/validation_failure"]) | .annotations' /tmp/audit.log | tail -3
kubectl --context=admin get --raw /metrics | grep -E 'validating_admission_policy|admission_webhook' | head
```

Then set `validationActions` back to `[Deny]`.

:white_check_mark: **Expect:**

- `nolimit` is created this time, and `kubectl` prints a `Warning:` line with your message.
- The audit log has a `validation.policy.admission.k8s.io/validation_failure` annotation for the request.
- The metrics have `apiserver_validating_admission_policy_…` series, and **no** `apiserver_admission_webhook_…` series at all, because no webhook exists yet. Note that zero. It's the baseline.

**Why:** the same policy, three different consequences, chosen at bind time rather than at write time. A webhook can't do that, because a webhook's answer *is* the consequence.

### 5. Break the expression on purpose

First reference a field that doesn't exist. Change the expression to `object.spec.containers.all(c, has(c.limits.memory))` and apply the policy. Then try a Pod:

```sh
kubectl --context=admin get validatingadmissionpolicy require-memory-limit -o jsonpath='{.status}{"\n"}'
kubectl --context=admin run broken --image=busybox --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"broken","image":"busybox","resources":{"limits":{"memory":"32Mi"}}}]}}'
```

Then make a syntax error instead, for example a missing closing bracket, and apply again.

:white_check_mark: **Expect:**

- The missing field is **accepted** at `apply`. `.status` stays empty here.
- The Pod is refused with an error saying the expression failed to evaluate (`no such key`). With `failurePolicy: Fail`, an expression that errors refuses the write.
- The syntax error is **refused** at `apply`, with a compile error.

**Why:** at write time, `object` has no schema, so only syntax and types the compiler can see are checked. Checking field names against the Pod schema is done afterwards by a controller in `kube-controller-manager`, which fills in `.status.typeChecking`. There's no controller-manager on `forge`, so that status never appears. You'll see it on a real cluster in [lab 20](20-the-same-rejection-twice.md).

Restore the working expression before you clean up.

## Takeaway

> A policy's consequence (deny, warn or audit) is chosen when you bind it, and its rule is checked when you write it. A webhook gives you neither.

## Write down

- [ ] The CEL expression and the exact refusal message.
- [ ] The three `validationActions` behaviours.
- [ ] What happened to the missing-field expression and to the syntax error, and which component would have filled in `.status.typeChecking`.

## Clean up

Delete the pods, the binding and the policy, in that order:

```sh
kubectl --context=admin delete pod nolimit withlimit
kubectl --context=admin delete validatingadmissionpolicybinding require-memory-limit
kubectl --context=admin delete validatingadmissionpolicy require-memory-limit
```

If you delete the policy first, the binding is left pointing at nothing. That's legal, and it silently does nothing. It's worth doing once to see.

**The apiserver and etcd stay up for one more lab.** [Lab 17](17-a-ca-and-a-serving-cert-by-hand.md) stops them. No topology is up.
