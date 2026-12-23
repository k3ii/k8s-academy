<a id="rolling-update-predictions"></a>
# Predict the ReplicaSet counts at every step of a rollout

!!! abstract "At a glance"
    **You will learn:** given `replicas`, `maxSurge` and `maxUnavailable`, you can write down the pod counts of the old and new ReplicaSets at each step of a rolling update. You do it *before* the update runs, and you're right, including the step where the total goes above `replicas`.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up.

    **Keep it running:** [lab 9](09-probes-three-kinds.md) rewires `deploy/web`.

## Why this matters

A rolling update follows two caps that you can compute in advance. Knowing them tells you how fast a rollout moves and why it stalls. You'll also see that a rollback doesn't build anything new. It scales an old, empty ReplicaSet back up. [The incident note](24-the-incident-note.md) has to explain that mechanism. [Module 1.3](../../phases/01-operate-shallow.md#m1-3) wants your predictions, not your observations.

## Steps

### 1. Make a Deployment with awkward numbers

Use numbers that keep the arithmetic non-trivial:

```yaml
spec:
  replicas: 5
  strategy:
    rollingUpdate: {maxSurge: 2, maxUnavailable: 1}
```

Give it a slow start, so the in-between states last long enough to see. A slow command alone isn't enough. With no readiness probe, a pod counts as ready the moment its container starts, so the rollout would rush past every state. Pair the delay with a probe that fails until nginx listens:

```yaml
command: ["sh","-c","sleep 15; exec nginx -g 'daemon off;'"]
readinessProbe: {httpGet: {path: /, port: 80}, periodSeconds: 2}
```

Both go under the container named `app`, which step 3 updates.

:white_check_mark: **Expect:** `deploy/web` with five ready pods. Each one shows `0/1` for about 15 seconds before it turns `1/1`.

### 2. Write the prediction table first

Each row is a moment in time. The columns are old RS pods, new RS pods, total, and ready. Predict the maximum total and the minimum ready count. Then state the general rule: what caps each number?

### 3. Roll it and watch

```sh
kubectl set image deploy/web app=nginx:1.27
kubectl get rs -w -o custom-columns=NAME:.metadata.name,DESIRED:.spec.replicas,CURRENT:.status.replicas,READY:.status.readyReplicas
```

In another terminal, follow it from the Deployment's side:

```sh
kubectl rollout status deploy/web
```

:white_check_mark: **Expect:**

- The maximum total is `replicas + maxSurge`.
- The minimum ready count is `replicas - maxUnavailable`.

**Why:** the controller moves in whichever direction has slack.

### 4. Roll again with no surge

Set `maxSurge: 0, maxUnavailable: 1`, predict again, then roll.

:white_check_mark: **Expect:** the total never exceeds `replicas`. The rollout goes one pod at a time and takes visibly longer.

**Why:** with no surge, the only slack is one unavailable pod. That's also why such a rollout stalls completely if a new pod never becomes ready.

### 5. Undo the rollout

Predict first: does it create a *third* ReplicaSet, or reuse the first one?

```sh
kubectl rollout undo deploy/web
kubectl get rs
```

Look at each ReplicaSet's `pod-template-hash`.

:white_check_mark: **Expect:** the undo **reuses** the old ReplicaSet. It was still there at zero replicas, with the same `pod-template-hash`.

**Why:** scaling that ReplicaSet back up is the whole of a rollback.

### 6. Count the kept ReplicaSets

Roll three more times, then:

```sh
kubectl get rs
kubectl rollout history deploy/web
kubectl get deploy/web -o jsonpath='{.spec.revisionHistoryLimit}{"\n"}'
```

To see the scale-down events in order, run `kubectl describe rs <old>` on an old ReplicaSet.

:white_check_mark: **Expect:** the number of ReplicaSets kept matches what `revisionHistoryLimit` allows.

## Takeaway

> A rollout never exceeds `replicas + maxSurge` pods, and never drops below `replicas - maxUnavailable` ready.

## Write down

- [ ] The prediction table, with the actual counts beside each prediction.
- [ ] The two capping rules, one line each.

## Clean up

Leave `deploy/web` in place. [Lab 9](09-probes-three-kinds.md) rewires it. **Keep the topology up.**
