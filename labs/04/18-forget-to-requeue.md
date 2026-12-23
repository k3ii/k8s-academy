<a id="forget-to-requeue"></a>
# The error you returned, and the retry that never came

!!! abstract "At a glance"
    **You will learn:** a `syncHandler` that returns an error is retried only because the worker loop chose to retry it. Remove that choice and the object stops reconciling forever, while every other object keeps working, the queue stays empty and no metric moves. You'll produce that state, then its neighbours: a retry with its backoff gone, and a backoff that never resets. Then you'll say which one an operator would notice first.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, with [your operator](15-the-hand-wired-loop.md) running and `alpha` reconciling. You've measured [the backoff](07-the-hot-loop-and-the-backoff-that-hides-it.md) and run [the kill drill](17-4c1-kill-it-mid-reconcile.md).

## Why this matters

[Lab 7](07-the-hot-loop-and-the-backoff-that-hides-it.md) covered over-retry, and [lab 17](17-4c1-kill-it-mid-reconcile.md) covered interruption. This is the third corner, under-retry, and it's the quiet one. The worker loop's three queue calls, `AddRateLimited`, `Forget` and `Done`, each look optional. Each one, dropped or misplaced, breaks the operator differently, and only one of those breakages shows up on a graph.

## Steps

### 1. Make one `Ensemble` fail reliably

Point it at a namespace that doesn't exist, so the registry write returns `NotFound`:

```sh
kubectl -n academy-lab apply -f - <<'EOF'
apiVersion: academy.k3ii.dev/v1alpha1
kind: Ensemble
metadata: {name: doomed}
spec: {voices: 2, registryNamespace: nowhere}
EOF
```

:white_check_mark: **Expect:** `ensemble.academy.k3ii.dev/doomed created`, and error lines for `doomed` in the operator's log.

### 2. Watch the correct behaviour first

```sh
kubectl -n academy-lab get ensemble doomed -o jsonpath='{.status.conditions}{"\n"}'
```

:white_check_mark: **Expect:**

- `doomed` retries on the backoff curve you measured: the gaps between its log lines double.
- `alpha` is unaffected.
- `doomed`'s `Ready` condition carries a reason naming the missing namespace.

### 3. Break the worker loop three ways

Each change is one line. Predict the symptom first, then run each and repair it:

| Change | Predict the symptom |
|---|---|
| `Forget(key)` unconditionally, before checking the error | |
| drop the `AddRateLimited` on the error path entirely | |
| keep the requeue, never `Forget` on success | |

For each, answer three questions from outside the process:

- Does `alpha` still reconcile?
- Does `doomed` recover once you create the `nowhere` namespace (`kubectl create namespace nowhere`)?
- How long does `alpha` take to react to a change after `doomed` has been failing for ten minutes?

Watch the operator's log rate, the `Ready` condition on both objects, and how fast `alpha` reacts.

:white_check_mark: **Expect, change 1 (unconditional `Forget`):** the backoff is gone. `Forget` clears `doomed`'s failure count just before `AddRateLimited` reads it, so every retry gets the base delay. The retries are held only by the queue's shared token bucket: 10 per second with client-go's default limiter, 50 per second with `sample-controller`'s. The log scrolls. `doomed` recovers as soon as `nowhere` exists. This is lab 7's hot loop with a ceiling.

:white_check_mark: **Expect, change 2 (no `AddRateLimited`):** `doomed` is stuck, `alpha` is fine, and the process is idle. **Creating the missing namespace doesn't fix it.** Nothing re-enqueues the key, because nothing is watching the thing that changed. Only a write to the object, a restart or a resync gets it moving again.

:white_check_mark: **Expect, change 3 (no `Forget` on success):** it looks correct. `doomed` backs off as before and recovers once `nowhere` exists. `alpha` stays fast, because its changes arrive through `Add`, which isn't rate-limited. The damage is hidden: `doomed`'s failure count is never cleared. The next time it fails, its backoff picks up where the doubling left off, up to the 1000-second cap, and the limiter's per-key map grows by one entry for every key that has ever failed.

**Why a resync matters:** **a periodic resync turns "stuck forever" into "stuck for at most one resync period".** That's why the informer offers one, and why choosing zero is a decision, not a default.

:warning: **A resync only helps if your update handler enqueues it.** A resync delivers an update whose old and new objects have the same `resourceVersion`. `sample-controller`'s Deployment handler drops exactly those.

## Takeaway

> A failed reconcile is retried only because your worker loop asked for it. Under-retry is silent. Over-retry shows up on a graph.

**Which an operator notices first** is the sentence to write down. The hot loop shows up on a CPU graph and an apiserver request-rate graph within minutes. Under-retry shows up when somebody asks why their object never became ready, which may be never.

## Write down

- [ ] The three predictions and the three outcomes.
- [ ] The resync-interval sentence.
- [ ] Which of the three your own [operator](15-the-hand-wired-loop.md) does now. Check before [the stage-2 lab](19-stage-2-and-the-role-you-write-yourself.md) puts it in the cluster, where you can't watch its stdout.

??? question "Check yourself"
    After change 2, you create the `nowhere` namespace and `doomed` stays broken. Name three things that would get it reconciled again.

    ??? success "Answer"
        Any write to `doomed` itself (its update handler enqueues the key), a restart of the operator (the initial list enqueues every object), or a non-zero resync period, if the update handler doesn't drop same-`resourceVersion` updates.

## Clean up

Repair the worker loop to the correct version, then:

```sh
kubectl -n academy-lab delete ensemble doomed
kubectl delete namespace nowhere --ignore-not-found
```

:white_check_mark: **Expect:** `doomed`'s children go with it. That's the garbage collector, not your code. The `nowhere` namespace is gone too, if you created it.

The topology stays up.

??? info "Resource notes"
    Nothing new: two `Ensemble` objects and their children.
