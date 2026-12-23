<a id="rejected-at-authorization-not-admission"></a>
# The same request, refused at two different stages

!!! abstract "At a glance"
    **You will learn:** an authenticated user with no RBAC binding is refused **before** any admission plugin runs, and you can prove admission never saw the request. Bind the user, and the same request reaches admission, where a different refusal is waiting.

    **Before you start:** no topology. You need `forge`, the running apiserver with the audit log from [lab 6](06-a-url-becomes-a-requestinfo.md), and [the two users](05-hand-start-an-apiserver.md) in `tokens.csv`. [Lab 4](04-mis-sign-a-client-cert.md) made the same point one stage earlier, with a cert instead of a token.

## Why this matters

From the client, every refusal looks like "error when creating". The handler chain runs authorization before admission, so a request that fails authorization never reaches an admission plugin. This lab doesn't just assert that: you set a trap in admission and watch it not fire. The audit annotations are what separate the two refusals, which is why the audit log stays on for this module.

## Setup

### 1. Give `tenant` a ServiceAccount

The `ServiceAccount` admission plugin refuses any pod whose ServiceAccount doesn't exist. Normally the controller-manager creates a `default` ServiceAccount in every namespace. None is running here, so you create it yourself:

```sh
kubectl --context=admin create namespace tenant
kubectl --context=admin -n tenant create serviceaccount default
```

:white_check_mark: **Expect:** `namespace/tenant created` and `serviceaccount/default created`.

:warning: **If you skip this**, every pod in `tenant` is refused with `error looking up service account tenant/default`. That's an admission refusal too, but not the one this lab is about.

## Steps

### 1. Create a pod as `nobody`

```sh
kubectl --context=nobody run p1 --image=busybox --restart=Never -- sleep 3600
```

:white_check_mark: **Expect:** `403 Forbidden`: `pods is forbidden: User "nobody" cannot create resource "pods" in API group "" in the namespace "default"`.

### 2. Set a trap in admission

Make admission *loud*, so "admission never ran" is something you observe, not something you assume. The `LimitRanger` plugin is on by default and does nothing without a LimitRange. Give it one in the namespace `nobody` will write to:

```sh
kubectl --context=admin -n tenant create -f - <<'YAML'
apiVersion: v1
kind: LimitRange
metadata: {name: caps}
spec:
  limits:
    - type: Container
      max: {memory: 64Mi}
YAML
```

:white_check_mark: **Expect:** `limitrange/caps created`.

### 3. Ask for more memory than the LimitRange allows

This request would fail admission *if it ever got there*:

```sh
kubectl --context=nobody -n tenant run p2 --image=busybox --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"p2","image":"busybox","resources":{"limits":{"memory":"512Mi"}}}]}}' \
  -- sleep 3600
```

:white_check_mark: **Expect:** the same `403` as step 1, naming the *user, verb and resource*. The memory limit isn't mentioned.

**Why:** the LimitRange isn't mentioned because the plugin was never called. That absence is the evidence.

### 4. Bind `nobody`

Give `nobody` permission to create pods in `tenant`:

```sh
kubectl --context=admin -n tenant create role pod-writer --verb=create,get --resource=pods
kubectl --context=admin -n tenant create rolebinding nobody-edit \
  --role=pod-writer --user=nobody
```

:white_check_mark: **Expect:** `role.rbac.authorization.k8s.io/pod-writer created` and `rolebinding.rbac.authorization.k8s.io/nobody-edit created`.

**Why:** don't bind the built-in `edit` ClusterRole here. `edit` is an aggregated role: its rules are filled in by a controller in the controller-manager. With no controller-manager running, `kubectl get clusterrole edit -o yaml` shows no rules, and a binding to it grants nothing.

### 5. Send both requests again

Repeat step 3's command exactly. Then create a pod that stays within the limit:

```sh
kubectl --context=nobody -n tenant run p3 --image=busybox --restart=Never -v=8 2>&1 | grep -E 'HTTP/|Response Body' | tail -4
```

:white_check_mark: **Expect:**

- `p3` is created. The LimitRange gives it a default limit of 64Mi.
- `p2` fails with a message from `LimitRanger`: `pods "p2" is forbidden: maximum memory usage per Container is 64Mi, but limit is 512Mi`.

**Why:** same HTTP status, a completely different sentence, produced by a different stage. Two `403`s, one meaning *"not you"* and the other *"not that"*.

### 6. Read the audit log and the apiserver log

```sh
jq -r 'select(.user.username=="nobody") | [.verb,.objectRef.resource,.responseStatus.code,.annotations["authorization.k8s.io/decision"],.annotations["authorization.k8s.io/reason"]] | @tsv' /tmp/audit.log
grep -i 'forbidden\|denied' /tmp/apiserver.log | tail -20
```

:white_check_mark: **Expect:**

- Before the binding: `decision` is `forbid`, and the `reason` is empty. RBAC found no rule that matched, so it has nothing to say.
- After the binding: `decision` is `allow`, with a reason starting `RBAC: allowed by RoleBinding "nobody-edit/tenant"`, even on the `p2` attempt that then failed with `403`.

**Why:** `kubectl` prints both refusals as *"error when creating"*, so the client output makes them look like one failure with two wordings. The audit annotation separates them without any doubt.

## Takeaway

> A `403` from authorization means admission never ran. A `403` from admission comes with `decision: allow` in the audit log.

## Write down

- [ ] The two refusal messages, word for word, and the audit annotations for each.
- [ ] **The file that produced each one**: one under `plugin/pkg/auth/authorizer/rbac/`, one under `plugin/pkg/admission/limitranger/`.
- [ ] Add both to [the running list of failures that look identical from the client](04-mis-sign-a-client-cert.md).

## Clean up

Delete what's inside `tenant` first, then the namespace. Nothing is running to delete a namespace's contents for you, so anything left inside stays in etcd after the namespace is gone:

```sh
kubectl --context=admin -n tenant delete pods,limitrange,rolebinding,role,serviceaccount --all
kubectl --context=admin delete namespace tenant --wait=false
```

Delete any pods created in `default`. The namespace hangs in `Terminating`, for the reason [lab 5](05-hand-start-an-apiserver.md) showed. Remove its finalizer by hand to clear it:

```sh
kubectl --context=admin get namespace tenant -o json \
  | jq '.spec.finalizers=[]' \
  | kubectl --context=admin replace --raw /api/v1/namespaces/tenant/finalize -f -
```

The apiserver and etcd stay up. No topology is up.
