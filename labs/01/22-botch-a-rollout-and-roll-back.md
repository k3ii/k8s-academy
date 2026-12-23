<a id="botch-a-rollout-and-roll-back"></a>
# Chaos drill 1.C3 — wedge a rollout, then recover it

!!! abstract "At a glance"
    **You will learn:** a rollout with a broken new image stops rather than fails, and the service stays up. You'll diagnose it from `kubectl` output alone and reverse it in under three minutes. You'll also say which field capped the damage, and which object made the reversal possible.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up. Do this drill [by hand](../../strands/chaos.md#principle). **Run it twice**: once to explore, once against a clock. [The checklist times it at three minutes](../../phases/01-operate-shallow.md#checklist).

## Why this matters

A wedged rollout is invisible to users and to dashboards, and it stays wedged until somebody looks. That's what makes it dangerous. Here you learn to spot it fast and roll it back. The transcript you keep from this run is the raw material for [the incident note](24-the-incident-note.md), so take notes as you go.

## Setup

### 1. A Deployment that can't lose capacity

Use a Deployment at 5 replicas, with `maxSurge: 1, maxUnavailable: 0` and a readiness probe.

:white_check_mark: **Expect:** `deploy/web` shows `5/5` ready.

### 2. Keep traffic on it

Run a loop from a pod, and leave it running for the whole drill:

```sh
while true; do wget -qO- ...; sleep 0.2; done
```

:white_check_mark: **Expect:** a steady stream of responses. The loop turns "did anyone notice?" into a question with an answer.

## Steps

### 1. Break the rollout so it wedges, not crashes

Roll an image whose readiness probe never passes.

:white_check_mark: **Expect:** one new pod appears and stays `0/1`.

### 2. Observe before you fix anything

**Don't run `rollout undo` yet.** Run these in order, and write down what each one told you:

```sh
kubectl rollout status deploy/web --timeout=60s    # what does it say, and does it return?
kubectl get rs                                     # the counts
kubectl get pods                                   # which ones are not ready
kubectl describe pod <the new one>                 # the reason, in the Events block
```

:white_check_mark: **Expect:**

- `rollout status` never returns. Its timeout is the only reason you get your prompt back.
- The old ReplicaSet stays at full strength. The new one holds one unready pod.

### 3. Answer three questions from that output alone

- How many replicas are serving?
- How many replicas does the *old* ReplicaSet still have?
- What stopped the controller from continuing?

:white_check_mark: **Expect:** you can answer all three without running anything else.

### 4. Check the traffic loop

:white_check_mark: **Expect:** with `maxUnavailable: 0`, zero requests failed.

**Why:** the outage is entirely in the *deployment*, not in the service.

### 5. Roll back

```sh
kubectl rollout undo deploy/web
kubectl get rs
```

:white_check_mark: **Expect:** the old ReplicaSet scales back up. The wedged ReplicaSet goes to zero, and it is *kept*.

### 6. Repeat with `maxUnavailable: 2`

Run the whole drill again with `maxUnavailable: 2`, and compare the traffic loop's error count.

:white_check_mark: **Expect:** the same break now costs real requests. This experiment is what makes the field mean something.

### 7. Try all three break-shapes

Do each break once, one at a time:

- an image whose readiness probe never passes (done above)
- an image that does not exist
- a missing ConfigMap key

:white_check_mark: **Expect:**

- The missing image gives `ImagePullBackOff`, named right there in `get pods`.
- The missing ConfigMap key gives `CreateContainerConfigError`.
- The failing probe gives a `Running` pod that is `0/1`, and says nothing until you `describe` it.

**Rank the three by how long each takes you to spot.**

## Takeaway

> A wedged rollout stops, it doesn't fail. `maxUnavailable` caps the damage, and the kept old ReplicaSet makes the rollback possible.

## Write down

- [ ] The four observations from step 2.
- [ ] The three answers from step 3.
- [ ] The traffic loop's error counts for both `maxUnavailable` values.
- [ ] Your ranking from step 7.

**This transcript is the raw material for [the incident note](24-the-incident-note.md).** You can't write that note from memory, and this is the run you'll be writing about.

## Clean up

Run `kubectl rollout undo` back to a healthy image. Delete the traffic-loop pod. Confirm that `deploy/web` is fully ready before you leave. The topology stays.
