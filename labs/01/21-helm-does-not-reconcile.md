<a id="helm-does-not-reconcile"></a>
# Delete something Helm created and watch nothing happen

!!! abstract "At a glance"
    **You will learn:** Helm has no controller. Delete an object from a release, wait as long as you like, run `helm upgrade`, and watch the object *still* not come back.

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
```

:white_check_mark: **Expect:** it depends on two things: how your Helm version handles a no-op upgrade, and whether the render is byte-identical. Write down what you saw.

### 4. Upgrade with one value changed

Predict again, then run `helm upgrade` with one value changed and check `kubectl get svc $SVC`.

:white_check_mark: **Expect:** this time the Service comes back. The reason is not that Helm noticed the deletion.

**Why:** the upgrade *applied the whole new manifest*, found the object missing, and created it. That's an accident of apply semantics, not reconciliation.

### 5. Explain it with the three-way merge alone

Use only [the three-way merge](20-helm-upgrade-and-release-state.md). Don't invent a mechanism. Answer two questions:

- What does Helm PATCH?
- What does it do about an object that is in the new manifest but missing from the cluster?

:white_check_mark: **Expect:** both answers come from comparing the old manifest, the new manifest and the live state, once.

### 6. Try `--force`

```sh
helm upgrade --force t build/01-chart
```

:white_check_mark: **Expect:** `--force` changes the answer by changing the *verb*. It does not add a watch.

### 7. Say what a controller would do differently

Write the answer as a sentence about *when*, not *what*.

:white_check_mark: **Expect:** your sentence says a controller acts because time passed, not because someone ran a command.

## Takeaway

> Helm converges **when you run it**. A controller converges **because time passed**.

Level-triggered reconciliation is exactly what Helm doesn't have.

## Write down

- [ ] The one-sentence difference from step 7, in *when* terms. It's the whole GitOps argument, and now you have the experiment behind it.

## Clean up

Run `helm upgrade t build/01-chart` to restore the release to health. The topology stays, because [the capstone chart](23-the-multi-service-app.md) builds on this release.
