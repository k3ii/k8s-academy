<a id="author-a-helm-chart"></a>
# A chart with a subchart, a helper and a real conditional

!!! abstract "At a glance"
    **You will build:** a chart that lints clean, renders correctly under three different value sets, and pulls in one subchart dependency.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up. Most of the work renders locally and needs no cluster.

    **Keep it running:** this chart is [the capstone's input](../../phases/01-operate-shallow.md#capstone). [The multi-service app](23-the-multi-service-app.md) grows it rather than starting a new one, and [lab 20](20-helm-upgrade-and-release-state.md) reads the release you install here.

## Why this matters

A chart that passes `helm lint` can still be rejected by the API server. Here you gate the chart on `--dry-run=server`, which checks real objects, not just templates. Each of the four requirements below is the reason for one template. The last one, the checksum annotation, shows you something Helm does *not* do for you, which [kustomize gets for free](18-kustomize-base-and-overlays.md).

This chart is **not** one of [the eleven build-track artifacts](../../strands/build-mechanics.md#artifact-table). Those are Go modules, and nothing in `build-mechanics` applies here. It lives in `build/01-chart/` because it is committed code, and [the checklist](../../phases/01-operate-shallow.md#checklist) requires it to be committed.

## Steps

### 1. Lay out the chart

```
build/01-chart/
  Chart.yaml          with a dependencies: entry
  values.yaml         with a comment on every key that is not self-explanatory
  templates/
    _helpers.tpl      fullname, labels, selectorLabels, serviceAccountName
    deployment.yaml
    service.yaml
    configmap.yaml    the app's config, built from values; the checksum in step 5 hashes it
    ingress.yaml      wholly inside an {{- if .Values.ingress.enabled }}
    serviceaccount.yaml
    NOTES.txt         must print the actual reachable URL, not a placeholder
  charts/             the fetched subchart
```

:white_check_mark: **Expect:** every file above exists. `NOTES.txt` builds a real URL from values, not a placeholder.

### 2. Put the name and label logic in one helper

`_helpers.tpl` defines the name logic and the label logic once. Every template calls it.

:white_check_mark: **Expect:** no template hard-codes a name. A hard-coded name is the bug this requirement exists to prevent.

:warning: **If a name comes out longer than 63 characters,** it breaks the label value limit. This is why every generated chart has `trunc 63 | trimSuffix "-"`.

### 3. Make the Ingress a real conditional

`ingress.enabled` must decide whether the Ingress exists at all. It must not choose between two variants of it.

```sh
helm template t build/01-chart --set ingress.enabled=false | grep -c 'kind: Ingress'   # 0
diff <(helm template t build/01-chart --set ingress.enabled=true) \
     <(helm template t build/01-chart --set ingress.enabled=false)
```

:white_check_mark: **Expect:** the count is `0`. The diff is exactly the Ingress object.

### 4. Add a subchart dependency

Declare it in `Chart.yaml`. Use a `bitnami/*` chart, or a second chart of your own. Then set one of the child's values from the parent's `values.yaml`.

```sh
helm dependency update build/01-chart
helm template t build/01-chart --set subchart.replicaCount=3 | grep -A2 'replicas:'
```

:white_check_mark: **Expect:** the parent's override shows up in the subchart's rendered output.

### 5. Add a checksum annotation

Mount or reference the ConfigMap from `templates/configmap.yaml` in the Deployment. Then put this on the pod template, so that a ConfigMap change causes a rollout:

```yaml
checksum/config: {{ include (print $.Template.BasePath "/configmap.yaml") . | sha256sum }}
```

:white_check_mark: **Expect:** the rendered Deployment carries a `checksum/config` hash. You prove it works in step 8.

### 6. Lint, then dry-run against the API server

```sh
helm lint build/01-chart
helm template t build/01-chart | kubectl apply --dry-run=server -f -
```

:white_check_mark: **Expect:** both pass.

:warning: **If `--dry-run=server` rejects something `lint` passed,** that's the division of labour: `lint` checks templates, and the API server checks objects. It catches schema errors that `lint` can't.

### 7. Install it for real

Check your client first with `helm version`. Labs 20 and 21 teach Helm 3's client-side three-way merge. On Helm 4, a new release uses server-side apply instead, so install with `--server-side=false` to keep labs 20 and 21 on the path they describe:

```sh
helm install t build/01-chart                       # Helm 3
helm install t build/01-chart --server-side=false   # Helm 4
```

:white_check_mark: **Expect:** `NOTES.txt` prints a URL, and the URL works.

**Why:** Helm 4 upgrades follow the apply method a release was installed with, so this one flag sets it for every later `helm upgrade` of `t`.

### 8. Prove the checksum annotation

Change a value in `values.yaml` that feeds the ConfigMap, then upgrade and watch the pods:

```sh
helm upgrade t build/01-chart
kubectl get pods -w
```

:white_check_mark: **Expect:** new pods replace the old ones, and the `checksum/config` value in the pod template changes.

**Why:** Helm doesn't watch the ConfigMap. The hash changes the pod template, and that is what triggers the rollout.

## Gate

Four conditions must hold:

- `helm lint` is clean.
- `--dry-run=server` is accepted.
- The Ingress is genuinely absent when it is disabled.
- The parent's override visibly reaches the subchart's rendered output.

Then `helm install` works for real, and `NOTES.txt` prints a URL that works.

## Takeaway

> `lint` checks templates, the API server checks objects, and Helm doesn't watch anything it rendered.

## Write down

- [ ] The rendered diff between `ingress.enabled` true and false, from step 3.
- [ ] One sentence on why the checksum annotation is needed at all. That sentence is about what Helm does *not* watch.

## Clean up

Keep the release installed. [Lab 20](20-helm-upgrade-and-release-state.md) reads it. The topology stays.
