<a id="kustomize-base-and-overlays"></a>
# Two overlays over one base, with no templating language

!!! abstract "At a glance"
    **You will build:** two environment-specific manifests from one base, with no placeholder of any kind in the YAML.

    **You will learn:** what kustomize does that a text templater structurally can't.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up. Steps 1 to 4 need no cluster at all, because `kustomize build` is a pure function of files.

    **Keep it running:** keep the files and commit them.

## Why this matters

kustomize patches structured objects instead of filling in text. That lets it do things a templater can't, like renaming a ConfigMap and every reference to it at once. It also has sharp edges, and one of them is silent. [Lab 19](19-author-a-helm-chart.md) builds the Helm version, and this lab shows the gap Helm has to fake.

## Steps

### 1. Lay out a base and two overlays

```
app/
  base/            kustomization.yaml, deployment.yaml, service.yaml, configmap.yaml
  overlays/dev/    kustomization.yaml
  overlays/prod/   kustomization.yaml
```

The base must be **deployable as it is**. That constraint is the whole design. A base with placeholders in it is not a base.

:white_check_mark: **Expect:** `kubectl kustomize base` renders valid manifests with nothing left to fill in.

### 2. Write the two overlays

Make `dev` differ by replica count and image tag. Make `prod` differ by those two, plus a resource block, plus an extra label on everything. Use the narrowest tool that does each job:

```yaml
# overlays/prod/kustomization.yaml
resources: [../../base]
namePrefix: prod-
commonLabels: {env: prod}
replicas: [{name: web, count: 4}]
images: [{name: nginx, newTag: '1.27'}]
patches:
  - path: resources.yaml
    target: {kind: Deployment, name: web}
```

:white_check_mark: **Expect:** both overlays build without errors.

### 3. Diff the two outputs before you apply anything

From `app/`:

```sh
diff <(kubectl kustomize overlays/dev) <(kubectl kustomize overlays/prod)
```

Every line should be a difference you asked for. The lines you didn't ask for are the lesson.

:white_check_mark: **Expect:** your three or four intended differences, plus the spread of `namePrefix` and of the label.

**Why:** the label also went into the Service's `selector`, not just its `metadata`. That's correct, and it's the sharpest edge in the tool. A `commonLabels` change is a selector change, and a Deployment's selector is immutable.

:warning: **If kustomize warns that `commonLabels` is deprecated**, that's expected. Its replacement, `labels` with `includeSelectors: true`, does the same thing, edge included.

### 4. Add a `configMapGenerator` and change one value

Add a `configMapGenerator`, and rebuild. Then change one value in its source file, and rebuild again.

:white_check_mark: **Expect:** the generated name carries a hash suffix. After the change, the name changes, *and the Deployment's reference changes with it*.

**Why:** the hash is kustomize's answer to a restart annotation. A ConfigMap change becomes a *new object with a new name*, so the pod template changes, so a rollout happens. Helm has no equivalent, and [that gap is why charts grow checksum annotations](19-author-a-helm-chart.md).

Say what this buys you that a hand-written ConfigMap doesn't.

### 5. Apply both overlays to two namespaces

Apply each overlay with `kubectl apply -k`, into its own namespace.

:white_check_mark: **Expect:** the two coexist, and the generator's hash suffix survived the round trip.

### 6. Patch something the target doesn't match

Write a patch for a field on a resource that the target selector doesn't match, and build.

:white_check_mark: **Expect:** kustomize says nothing at all. That silence is the thing to remember about the tool.

## Takeaway

> kustomize edits objects, not text. A generated ConfigMap gets a new name when it changes, and every reference follows, so a rollout happens on its own.

## Write down

- [ ] One paragraph on what kustomize does that a text templater can't, grounded in step 4.
- [ ] The unrequested lines from the step 3 diff.

## Clean up

```sh
kubectl delete -k overlays/dev
kubectl delete -k overlays/prod
```

Then delete the two namespaces. Keep the files and commit them. The topology stays up.
