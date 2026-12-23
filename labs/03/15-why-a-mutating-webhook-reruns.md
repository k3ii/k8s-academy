<a id="why-a-mutating-webhook-reruns"></a>
# Reinvocation, written as a claim before it is seen

!!! abstract "At a glance"
    **You will learn:** a mutating webhook can be called more than once for one request, but at most once more. It happens only if the webhook asked for it, and only if something changed the object after it ran. You'll state the rule, cite the code that enforces "at most once more", and predict which of three configurations re-runs.

    **Before you start:** `forge` and [the clone from lab 2](02-every-flag-located-in-source.md). No cluster is involved. **This is a reading lab with a written result.** [Lab 23](23-reinvocation-observed.md) scores your prediction, once there are two webhooks to show it with.

## Why this matters

[Lab 14](14-the-line-that-orders-the-chain.md) established the two-phase rule. Reinvocation is the one place that rule needs a qualification, so it's worth having the plain rule solid first. Writing the prediction down before you see it run is the point: being wrong on paper is cheap, and lab 23 tells you whether you were.

## Steps

### 1. Read the normative statement

Read **KEP-492** (`keps/sig-api-machinery/492-admission-webhooks` in `kubernetes/enhancements`), the section on mutating webhook reinvocation. Answer:

- What values can `reinvocationPolicy` take, and what's the default?
- What does the KEP promise about how many times a webhook may be called?

:white_check_mark: **Expect:** `Never` and `IfNeeded`, default `Never`. Reinvocation is opt-in.

### 2. Read the bookkeeping

Read two short files:

- `staging/src/k8s.io/apiserver/pkg/admission/plugin/webhook/mutating/reinvocationcontext.go`
- `staging/src/k8s.io/apiserver/pkg/admission/reinvocation.go`

Answer from the code:

- What state does the webhook reinvocation context hold *per webhook*, and what is the key?
- Which method decides whether a second pass happens at all, and what does it look at?
- What stops a third pass? Name the mechanism, not the intent.

:white_check_mark: **Expect:** the per-webhook state is set membership, keyed by the webhook's UID string. The decision and the limit are both in `reinvoker.Admit` in `reinvocation.go`, not in `reinvocationcontext.go`.

### 3. Find out who decides

Read `plugin.go` and `dispatcher.go` in the `mutating/` directory far enough to answer: **is the decision to re-run made per webhook, or for the whole set?**

:white_check_mark: **Expect:** the second pass runs the whole mutating chain again, in-tree plugins included. The per-webhook policy only filters which webhooks are called in that pass.

**Why:** a webhook may therefore see an object *it already mutated itself*. That makes idempotency a requirement, not good manners.

### 4. Predict

Three configurations, and one request that every webhook wants to mutate:

| | `reinvocationPolicy` | Position in the list | Does it re-run? |
|---|---|---|---|
| A | `Never` (default) | first | |
| B | `IfNeeded` | first | |
| C | `IfNeeded` | last | |

Fill in the last column. For each row, write the *one condition* that decides it.

:white_check_mark: **Expect:** a filled table with a condition per row. Don't check it yet. Lab 23 does that.

### 5. Write the falsifiable claim

[The checklist](../../phases/03-api-machinery.md#checklist) wants one paragraph, ending in a `file:line`, that says why a mutating webhook may be invoked more than once. Make it a sentence someone could check and find wrong. *"Because ordering is not guaranteed"* can't be checked, and it isn't the reason either.

Confirm your citation resolves at your sha, as in [lab 14](14-the-line-that-orders-the-chain.md):

```sh
cd ~/src/kubernetes
git log -1 --format='%h %cd %s' --date=short \
  -- staging/src/k8s.io/apiserver/pkg/admission/plugin/webhook/mutating/reinvocationcontext.go \
     staging/src/k8s.io/apiserver/pkg/admission/reinvocation.go
```

:white_check_mark: **Expect:** a sha, a date and a subject line.

??? success "The answer to step 4, for after lab 23"
    B re-runs and C usually doesn't, for one reason stated twice: a webhook re-runs when the object changed *after* it saw it. A later webhook changed the object after B, and normally nothing runs after C. A is the cheap case. `Never` is the default, so **most webhooks are never reinvoked**, which is why the failure this rule prevents is rare and nasty rather than common.

    C isn't guaranteed to stay at one call. If B's second call changes the object again, or an in-tree plugin changes it during the second pass, C is called again in that same pass. Read the `RequireReinvokingPreviouslyInvokedPlugins` calls in `dispatcher.go` to see why. There is still no third pass.

## Takeaway

> A mutating webhook re-runs only if it opted in and the object changed after it ran, and the chain runs at most twice. So every mutating webhook must be idempotent.

## Write down

- [ ] The three-row prediction table, with the condition for each row.
- [ ] The falsifiable claim, with its `file:line`.

## Clean up

Nothing was created. **The apiserver and etcd stay up.** No topology is up.
