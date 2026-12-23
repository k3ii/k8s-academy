<a id="stomp-it-back"></a>
# Two edits: one gets stomped, one survives

!!! abstract "At a glance"
    **You will learn:** the controller corrects only what it computes. You'll predict, before making them, which hand edits get reverted and which stand. The boundary between them is the definition of "desired state" for *this* controller, not a general property of Kubernetes.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), with [the instrumented `sample-controller`](04-five-log-lines-five-stages.md) still running on [`forge`](../../strands/lab-topologies.md#build-guest) and `example-foo` in place. Its `STAGE/` tags tell you *why* each edit was or wasn't corrected, not only *that* it was.

## Why this matters

Before you build your own controller, you need to know what "owning" an object means. It isn't the whole object: it's exactly the fields the reconcile computes. That scope is a design decision. It's also the miniature version of level-triggered behaviour, which [module 4.1](../../phases/04-controllers.md#m4-1) names and [drill 4.C1](17-4c1-kill-it-mid-reconcile.md) tests at full size.

## Steps

### 1. Predict all four

Write your prediction for each edit first: stomped, or survives?

| Edit | Prediction |
|---|---|
| `kubectl scale deploy example-foo --replicas=5` | |
| `kubectl label deploy example-foo colour=blue` | |
| edit `foo.status.availableReplicas` to `99` | |
| edit `foo.spec.replicas` to `3` | |

:white_check_mark: **Expect:** four written predictions, before you run anything.

### 2. Scale the Deployment

Watch `/tmp/trace.log` in another session for each edit.

```sh
kubectl scale deploy example-foo --replicas=5; sleep 10; kubectl get deploy example-foo
```

:white_check_mark: **Expect:** **stomped**. Within a second or two the Deployment is back to `1/1`. The trace shows `STAGE/enqueue` (from the Deployment handler), then `STAGE/read` and a `STAGE/write` updating the Deployment.

**Why:** `syncHandler` compares `foo.Spec.Replicas` with the Deployment's replicas. They differ, so it writes.

### 3. Label the Deployment

```sh
kubectl label deploy example-foo colour=blue; sleep 10; kubectl get deploy example-foo --show-labels
```

:white_check_mark: **Expect:** **survives**. `colour=blue` is still there. The trace shows a pass, but no `STAGE/write` to the Deployment.

**Why:** the controller builds a Deployment spec and compares **one field**, the replica count. A label it didn't set isn't a field it compares.

### 4. Patch the `Foo`'s status

```sh
kubectl patch foo example-foo --subresource=status --type=merge -p '{"status":{"availableReplicas":99}}'
kubectl get foo example-foo -o jsonpath='{.status.availableReplicas}{"\n"}'
```

:white_check_mark: **Expect:** **stomped**, back to `1`. The trace shows a pass on the `Foo` and a `STAGE/write` for its status.

**Why:** it's stomped by a *different* path. Nothing about the Deployment changed, so the Deployment handler stays quiet. Your patch is an update event on the `Foo` itself, and the next reconcile of the `Foo` re-derives the status from the Deployment and writes it back.

### 5. Patch the `Foo`'s spec

```sh
kubectl patch foo example-foo --type=merge -p '{"spec":{"replicas":3}}'
kubectl get deploy example-foo
```

:white_check_mark: **Expect:** **honoured**. The Deployment goes to `3/3`.

**Why:** this one *is* the desired state, and the whole loop exists to serve it.

## Takeaway

> What gets corrected is exactly what the reconcile computes. Nothing compares your edit to a stored baseline.

Two things follow, and both are worth writing down before you build your own:

- **A controller that stomps everything is a controller nobody can operate.** The surviving label isn't a gap. It's why a Deployment managed by an operator can still carry an annotation from a service mesh or a cost tool. The *scope of the computed spec* has real consequences.
- **The stomp isn't triggered by your edit being wrong.** It's triggered by an event arriving and the reconcile re-deriving the answer. That's what level-triggered means. Interrupt it anywhere, and the next pass computes the same answer from the same inputs.

## Write down

- [ ] Your four predictions with the outcome beside each.
- [ ] One sentence naming the boundary: *this controller's desired state is ⟨these fields⟩ of the Deployment, and nothing else.*

??? question "Check yourself"
    Label the Deployment first, *then* scale it to 5. Does `colour=blue` survive?

    ??? success "Answer"
        No. To fix the replica count, `syncHandler` calls `Update` with a whole new Deployment from `newDeployment(foo)`, which carries no `colour` label. The label survives only as long as no correction happens. "Not compared" doesn't mean "preserved".

## Clean up

```sh
kubectl delete -f artifacts/examples/example-foo.yaml
```

Stop the controller with `Ctrl-C`. **Leave the `Foo` CRD installed.** The topology stays. [Lab 8](08-deltas-are-per-key.md) is next on this cluster, after two labs that don't use it.

??? info "Resource notes"
    The sample `nginx` Deployment runs five replicas for a few seconds in step 2, and three after step 5, on the [`pair`](../../strands/lab-topologies.md#pair) worker. Deleting the `Foo` removes the Deployment and its pods through the owner reference. Nothing else in the phase needs more than one pod of it.
