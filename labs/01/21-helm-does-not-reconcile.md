<a id="helm-does-not-reconcile"></a>
# Delete something Helm created and watch nothing happen

!!! abstract "At a glance"
    **You will learn:** Helm has no controller. Delete an object from a release, wait as long as you like, and nothing puts it back. Run `helm upgrade` with no changes, and it comes back at once. Helm converges when you run it, never because time passed.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, with release `t` from [lab 20](20-helm-upgrade-and-release-state.md).

## Why this matters

You've already watched a controller put things back three times in this phase: in [1.C1](13-delete-a-managed-pod.md), in [the status stomp](07-stomp-the-status.md), and in [the endpoint rebuild](17-break-the-endpoints.md). Helm is not like that. It converges only when you run it. This lab turns that difference into an experiment, and the experiment is the whole argument for [Flux](../../phases/04-controllers.md).

## Steps

### 1. Delete the release's Service

Find the Service your chart created, then delete it and note the time:

```sh
kubectl get svc -l app.kubernetes.io/instance=t
SVC=t-chart                      # use your Service's name from the list above
kubectl delete svc $SVC; date
```

:white_check_mark: **Expect:** the Service is gone.

### 2. Wait five minutes, then ask Helm

```sh
helm status t
helm list
```

:white_check_mark: **Expect:** `helm status t` says `deployed`, and `helm list` shows one healthy release. Neither has noticed the deletion.

**Why:** there is no process anywhere whose job is to look. Nothing happens after five minutes, an hour, or a week.

### 3. Upgrade with no value changes

Predict first: will the Service come back?

```sh
helm upgrade t build/01-chart
kubectl get svc $SVC
helm history t
```

:white_check_mark: **Expect:** the Service comes back, usually with a different ClusterIP. `helm history t` shows a new revision, even though nothing in the chart changed.

**Why:** an upgrade walks every object in the new manifest and asks the API server for it. An object that is missing gets created. Helm didn't notice the deletion in step 2; it found the gap only because you ran it. Helm 4 with server-side apply gives the same result, because an apply also creates a missing object.

### 4. Explain it with the three-way merge alone

Use only [the three-way merge](20-helm-upgrade-and-release-state.md). Don't invent a mechanism. Answer two questions:

- What does Helm PATCH?
- What does it do about an object that is in the new manifest but missing from the cluster?

:white_check_mark: **Expect:**

- Helm patches each object that exists, with the diff of the old manifest, the new manifest and the live state.
- A missing object has no live state to diff against, so Helm creates it outright.
- Both decisions are made once, at the moment you run the command.

### 5. Try `--force`

```sh
helm upgrade --force t build/01-chart           # Helm 3
helm upgrade --force-replace t build/01-chart   # Helm 4 (--force still works, with a warning)
```

:white_check_mark: **Expect:** another revision. `--force` changes the *verb*: Helm replaces each whole object instead of patching it. It does not add a watch.

### 6. Say what a controller would do differently

Write the answer as a sentence about *when*, not *what*.

:white_check_mark: **Expect:** your sentence says a controller acts because time passed, not because someone ran a command. In step 2, a controller would have put the Service back within seconds, with nobody running anything.

## Takeaway

> Helm converges **when you run it**. A controller converges **because time passed**.

Level-triggered reconciliation is exactly what Helm doesn't have.

## Write down

- [ ] The one-sentence difference from step 6, in *when* terms. It's the whole GitOps argument, and now you have the experiment behind it.

## Clean up

[The capstone](23-the-multi-service-app.md) grows the *chart*, not this release. It installs a new release called `app`. Uninstall `t` so that its objects and its Ingress host don't collide with `app`:

```sh
helm uninstall t
kubectl get secrets --field-selector type=helm.sh/release.v1   # nothing left for t
```

The topology stays.
