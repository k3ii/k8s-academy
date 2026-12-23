<a id="stage-2-and-the-role-you-write-yourself"></a>
# Stage 2: the same binary, and a ClusterRole discovered one 403 at a time

!!! abstract "At a glance"
    **You will build:** [stage 2](../../strands/build-mechanics.md#two-stages) of build artifact 1. The operator becomes an image in the registry, running as a Deployment in `academy-build` under its own ServiceAccount. Its ClusterRole starts **empty**, and you add exactly the rule each failure asks for. The finished role is the artifact; the sequence of 403s is the exercise.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You build and push the image on [`forge`](../../strands/lab-topologies.md#build-guest). You need [the stage-1 operator](15-the-hand-wired-loop.md), unchanged.

    **Keep it running:** keep the image and the manifests. [Drill 4.C2](25-4c2-a-finalizer-that-never-completes.md) breaks this role, and [the diff](33-the-diff.md) compares this directory with what `kubebuilder` generates.

## Why this matters

You don't edit one line of reconcile logic here. That is the point of the two-stage split: what changes is everything *around* the code. The biggest change is who the operator is. With `go run` it used your admin kubeconfig and could do anything. In the cluster it is a ServiceAccount that can do nothing until you say so. A role built from evidence is both narrower and more complete than one built by guessing.

The build mechanics belong to the strand and aren't repeated here: [the registry](../../strands/build-mechanics.md#registry), [the `scratch` base image](../../strands/build-mechanics.md#base-image), [the identity convention](../../strands/build-mechanics.md#identity), and [the sizing rule](../../strands/build-mechanics.md#sizing), including the memory limit you must decide and write down rather than default. This lab adds the authorization.

## Setup

### 1. Stop the `go run` copy

Stop the stage-1 operator on `forge` before the in-cluster one starts.

:white_check_mark: **Expect:** no operator process left on `forge` (`pgrep -af cmd/operator` prints nothing).

**Why:** two operators reconciling the same objects is [drill 4.C3](30-4c3-two-replicas-no-leader-election.md). Meeting it here by accident wastes the drill.

### 2. Lay out the manifests

```
build/04-operator-clientgo/deploy/
  namespace.yaml         academy-build already exists from P3; reuse it
  serviceaccount.yaml
  clusterrole.yaml       <- starts empty. This is the exercise.
  clusterrolebinding.yaml
  deployment.yaml        one replica, memory request set, limit argued
```

:white_check_mark: **Expect:** five files. The Deployment sets `serviceAccountName` and runs one replica with a memory request and a limit you can justify.

## Steps

### 1. Deploy with an empty ClusterRole

Push the image, then deploy with a ClusterRole that has **no rules at all**:

```yaml
rules: []
```

:white_check_mark: **Expect:** the pod is `Running`. Starting needs no permissions; doing anything does.

### 2. Read the first failure, and only the first

```sh
kubectl -n academy-build logs deploy/academy-operator --tail=20
```

:white_check_mark: **Expect:** reflector errors like `failed to list *v1alpha1.Ensemble: ensembles.academy.k3ii.dev is forbidden: User "system:serviceaccount:academy-build:academy-operator" cannot list resource "ensembles" in API group "academy.k3ii.dev" at the cluster scope`. The ConfigMap informer fails the same way at the same moment.

**Why:** the informers start before any reconcile. Until they sync, nothing else runs, so the first 403s are always `list` and `watch`.

### 3. Add one rule, then repeat

Add exactly the rule the failure names: the API group, the resource and the single verb. No wildcard, no full verb set. Apply the ClusterRole again and read the next failure. Repeat until the operator is quiet and `alpha` reconciles again.

Keep a table as you go:

| # | Message | Rule added | Which part of the operator needed it |
|---|---|---|---|
| 1 | | | |

:white_check_mark: **Expect:** five or six rounds. The order they arrive in is the informative part:

- `list` and `watch` on `ensembles` and `configmaps` come first, from the informers.
- `get` on `ensembles` does **not** appear. The lister reads the cache and never asks the server. That absence surprises people, and it's why a guessed role is usually both too wide and missing something.

**Why:** RBAC changes take effect at once, so you don't need to restart the pod. The reflector retries on its own backoff (up to 30 s), so give it a moment before reading the log again.

:warning: **If your operator records Events,** a refused event shows up as a logged `events is forbidden` error, not as a failed reconcile. Add `create` and `patch` on `events` for the API group your recorder writes to.

### 4. Check the three rules people leave out

Your table should contain these. If one is missing, the 403 for it hasn't arrived yet:

- **`update` on `ensembles`.** Not for the spec, which the operator never writes, but for the **finalizer**. It lives in `metadata`, so adding or removing it is a write to the main resource.
- **`update` on `ensembles/status`.** A separate resource string for a separate subresource. This is the split [the gate asserts](16-envtest-is-a-real-apiserver.md).
- **`create` and `delete` on `configmaps` in two namespaces.** This is why it's a ClusterRole and not a Role. The registry namespace comes from the object's *spec*, so you can't fix the operator to a list of namespaces at deploy time.

:white_check_mark: **Expect:** all three are in your finished `rules:` block, each with a row in the table.

**Why:** the third one shows an API design decision becoming an authorization decision. Say in the write-up what a narrower design would have looked like.

??? info "Why you don't need `ensembles/finalizers`"
    An owner reference with `blockOwnerDeletion: true` needs `update` on the owner's `finalizers` subresource, but only when the `OwnerReferencesPermissionEnforcement` admission plugin is on. kubeadm doesn't enable it, so `pair` never asks. On a cluster that does, `ensembles/finalizers` is one more 403 in your table.

## Gate

Unchanged. [`envtest`](16-envtest-is-a-real-apiserver.md) gates the code, and the code didn't change. Stage 2 is gated by the cluster doing what the `go run` did. Check it by running [the reconcile drill](17-4c1-kill-it-mid-reconcile.md) against the pod:

```sh
kubectl -n academy-build delete pod -l app=academy-operator
```

:white_check_mark: **Expect:** a new pod starts and `alpha` converges exactly as it did after the `go run` restart.

**Why:** deleting a pod is not a SIGKILL. The kubelet sends SIGTERM and waits out the grace period, even with `--force --grace-period=0`, so it's a graceful stop if your `main.go` handles signals. For a true SIGKILL, kill the container's process on the node, as [lab 28](28-two-replicas-one-lease.md) does:

```sh
POD=$(kubectl -n academy-build get pod -l app=academy-operator -o jsonpath='{.items[0].metadata.name}')
CID=$(ssh zain@10.10.10.131 "sudo crictl ps -q --pod \$(sudo crictl pods -q --name $POD)")
PID=$(ssh zain@10.10.10.131 "sudo crictl inspect -o go-template --template '{{.info.pid}}' $CID")
ssh zain@10.10.10.131 "sudo kill -KILL $PID"
```

Both must converge.

## Verify from outside

Look at the operator's identity from the cluster's side, not from your code:

```sh
kubectl -n academy-build get deploy academy-operator -o jsonpath='{.spec.template.spec.serviceAccountName}'
kubectl auth can-i --list --as=system:serviceaccount:academy-build:academy-operator | sort
kubectl auth can-i update ensembles --subresource=status --as=system:serviceaccount:academy-build:academy-operator -n academy-lab
```

:white_check_mark: **Expect:** `academy-operator`, a sorted list that matches your table row for row, and `yes`.

**Why:** use `--subresource=status`, not `ensembles/status`. `kubectl auth can-i` reads `ensembles/status` as *the ensemble named `status`*, and answers a different question.

## Takeaway

> A role grown from 403s contains what the operator does, not what you think it does. The cache explains the verbs that are missing; the finalizer and the status subresource explain the ones nobody predicts.

## Write down

- [ ] The numbered 403 table.
- [ ] The finished `rules:` block.
- [ ] The memory limit decision, with its argument.

??? question "Check yourself"
    Your operator reads every `Ensemble` it reconciles. Why does its role have no `get` on `ensembles`?

    ??? success "Answer"
        It reads them through the lister, which serves from the informer's cache. The cache is filled by `list` and `watch`, so those are the only read verbs the server ever sees.

## Clean up

Scale the Deployment to zero, then start the `go run` copy again for the next module. Leaving both running is the accident from setup step 1.

```sh
kubectl -n academy-build scale deploy academy-operator --replicas=0
```

Keep the image and the manifests. The topology stays up.

??? info "Resource notes"
    One more small Deployment on [`pair`](../../strands/lab-topologies.md#pair), sized [by the strand's rule](../../strands/build-mechanics.md#sizing).
