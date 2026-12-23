<a id="managedfields-and-a-conflict"></a>
# Two owners, one field, one conflict

!!! abstract "At a glance"
    **You will learn:** `managedFields` records which manager owns each field. When a second manager applies a different value to a field the first one owns, the apiserver refuses with a `409` that names the field and the owner. You'll make the same edit succeed four ways, and each one leaves ownership in a different state.

    **Before you start:** nothing built. The reading is [KEP-555](../../phases/03-api-machinery.md#m3-5). This is the only lab in the phase where the interesting part of the object is its metadata, not its spec. It runs on [`pair`](../../strands/lab-topologies.md#pair), continued.

## Why this matters

Several tools write to the same objects: your manifests, an autoscaler, `kubectl scale`, a controller. With server-side apply, the apiserver keeps a record of who set each field. That record decides who wins a disagreement, and what happens when you delete a line from your YAML. Teams that don't understand it lose fields in production. Here you meet the rules on a throwaway Deployment.

## Setup

### 1. Write the two manifests

```sh
cat > deploy.yaml <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: {name: web}
spec:
  replicas: 2
  selector: {matchLabels: {app: web}}
  template:
    metadata: {labels: {app: web}}
    spec:
      containers:
      - name: web
        image: nginx
EOF
sed 's/replicas: 2/replicas: 3/' deploy.yaml > deploy-changed-replicas.yaml
```

:white_check_mark: **Expect:** two files that differ only in `replicas`.

## Steps

### 1. Apply as alice and read what the apiserver recorded

```sh
kubectl apply --server-side --field-manager=alice -f deploy.yaml
kubectl get deploy web -o json | jq '.metadata.managedFields'
```

Read the `fieldsV1` structure until you can say what the `f:`, `k:` and `v:` prefixes mean. Don't skip this. The rest of the lab is unreadable without it.

:white_check_mark: **Expect:** an entry with `manager: alice`, `operation: Apply`, and a `fieldsV1` tree that includes `f:spec` → `f:replicas`. There is a second entry for `kube-controller-manager` with `operation: Update` and `subresource: status`.

**Why:** `f:` names a field. `k:` names a list item by its key fields. `v:` names a list item by its value, used for lists of plain values.

### 2. Apply a different value as bob

```sh
kubectl apply --server-side --field-manager=bob -f deploy-changed-replicas.yaml
```

:white_check_mark: **Expect:** a `409`: `Apply failed with 1 conflict: conflict with "alice": .spec.replicas`. The message also lists your options.

### 3. Resolve the conflict four ways

Do each one, record `managedFields`, then reset with `kubectl delete deploy web` and step 1 before the next:

| Way | Command | What it does to ownership |
|---|---|---|
| Force | `kubectl apply --server-side --field-manager=bob --force-conflicts -f deploy-changed-replicas.yaml` | |
| Share | bob applies the **same** value as alice: `kubectl apply --server-side --field-manager=bob -f deploy.yaml` | |
| Yield | remove `replicas` from alice's manifest, re-apply as alice, then apply as bob | |
| Sidestep | `kubectl scale deploy web --replicas=3` | |

Predict the last row first. `kubectl scale` isn't an apply. What manager name appears, and does the conflict check run at all?

:white_check_mark: **Expect:**

- **Force:** bob owns `replicas`. alice no longer does.
- **Share:** no conflict. Both alice and bob list `f:replicas`.
- **Yield:** when alice re-applies without `replicas`, the field is **removed** and the Deployment drops back to the default of 1. Then bob's apply succeeds and bob owns it.
- **Sidestep:** a new entry with `manager: kubectl`, `operation: Update` and `subresource: scale`. No conflict. The update takes ownership of `replicas` away from alice.

**Why:** applies conflict when they disagree. Updates never conflict; they take ownership of whatever they change.

:warning: **If alice applies again after the sidestep**, she now conflicts with `kubectl`. An update can take a field away from an applier without any warning.

### 4. Do the same with a list field

Add a container port as alice, then a second port as bob:

```sh
yq '.spec.template.spec.containers[0].ports=[{"containerPort":80}]' deploy.yaml | kubectl apply --server-side --field-manager=alice -f -
cat <<'EOF' | kubectl apply --server-side --field-manager=bob -f -
apiVersion: apps/v1
kind: Deployment
metadata: {name: web}
spec:
  template:
    spec:
      containers:
      - name: web
        ports: [{containerPort: 8080}]
EOF
kubectl get deploy web -o json | jq '.metadata.managedFields[] | {manager, fields: .fieldsV1["f:spec"]["f:template"]["f:spec"]["f:containers"]}'
```

If you don't have `yq`, edit a copy of `deploy.yaml` by hand.

Then find where the list's key is declared. It isn't in the manifest. It's a marker on the Go type in `staging/src/k8s.io/api/core/v1/types.go`. Quote the line.

:white_check_mark: **Expect:**

- alice owns `k:{"containerPort":80,"protocol":"TCP"}`. bob owns `k:{"containerPort":8080,"protocol":"TCP"}`. Both own the container `k:{"name":"web"}`.
- The markers above `Ports` in `Container` read `+listType=map`, `+listMapKey=containerPort` and `+listMapKey=protocol`.

**Why:** the key is two fields, not one. The same port number on TCP and UDP is two different list items.

### 5. Remove a field from alice's manifest

Reset to step 1. Add a label as alice, then apply again without it. Only alice owns that label. Predict what happens first.

```sh
yq '.metadata.labels={"team":"a"}' deploy.yaml | kubectl apply --server-side --field-manager=alice -f -
kubectl apply --server-side --field-manager=alice -f deploy.yaml
kubectl get deploy web -o jsonpath='{.metadata.labels}{"\n"}'
```

:white_check_mark: **Expect:** the `team` label is gone.

**Why:** an apply means "this is the full set of fields I own". A field you owned and left out is deleted, **if no other manager also owns it**. If another manager shares it, you just stop owning it and the value stays.

## Takeaway

> Server-side apply tells you who owns what and refuses silent overwrites. Updates never conflict. And leaving a field out of an apply deletes it.

The old client-side model silently took the field. The `409` is the biggest practical difference.

## Write down

- [ ] The `f:`, `k:` and `v:` prefixes in your own words.
- [ ] The four ownership outcomes from step 3.
- [ ] The list-key marker lines from step 4.
- [ ] The step 5 result as a rule you would tell a colleague.

??? question "Check yourself"
    An HPA manages `replicas` on a Deployment, and your GitOps tool applies a manifest that also sets `replicas`. What goes wrong, and what is the usual fix?

    ??? success "Answer"
        The HPA's writes are updates, so they take `replicas` away from your applier. Your next apply then conflicts, or with force it resets the replica count. The usual fix is to remove `replicas` from the applied manifest and let the HPA own it.

## Clean up

```sh
kubectl delete deploy web
rm deploy.yaml deploy-changed-replicas.yaml
```

**Keep `pair` running.** [APF](38-which-flowschema-caught-the-request.md) is next.
