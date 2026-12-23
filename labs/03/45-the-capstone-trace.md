<a id="the-capstone-trace"></a>
# The capstone: one `kubectl apply`, cited end to end

!!! abstract "At a glance"
    **You will build:** [the capstone](../../phases/03-api-machinery.md#capstone) as the phase specifies it. That's a serving cluster with three webhooks on it, and a written trace of one `kubectl apply` from the client to the etcd transaction. Every stage is cited to `file:line` in the tree you've been reading, and every citation is checked live.

    **Before you start:** all of the phase. The instrumentation from [the create.go lab](08-the-order-of-calls-in-create-go.md) is the backbone. The trace's spine is the five log points you added there. They let you confirm citations instead of assuming them. This lab runs on [`pair`](../../strands/lab-topologies.md#pair), re-provisioned. See the resource notes for why.

## Why this matters

You've studied each stage of a request on its own. The capstone joins them into one path and makes you prove each link. A trace like this is what you reach for when a request behaves strangely in production: you know every place it could have been changed, delayed or refused. Graders, and colleagues, will check your line numbers. Expect to lose a few, and treat that as the exercise working.

## Setup

### 1. Provision `pair`

Follow [the strand](../../strands/lab-topologies.md#provision).

:white_check_mark: **Expect:** two `Ready` nodes.

### 2. Redeploy the three webhooks

The images are still in the registry on [`forge`](../../strands/lab-topologies.md#build-guest). Nothing needs rebuilding:

```sh
kubectl apply -k build/03-validating-webhook/deploy/
kubectl apply -k build/03-mutating-webhook/deploy/
kubectl apply -k build/03-conversion-webhook/deploy/
```

:white_check_mark: **Expect:** `kubectl get validatingwebhookconfigurations,mutatingwebhookconfigurations` lists your two admission webhooks, and the CRD shows a `conversion` stanza with `strategy: Webhook`.

:warning: **If those directories don't exist**, you stored the manifests somewhere else. The fix belongs in the earlier labs, not here.

### 3. Restart the instrumented apiserver on `forge`

Start the apiserver from [module 3.1](05-hand-start-an-apiserver.md) again. The trace's log-point evidence comes from **that** apiserver, not from `pair`'s. `pair` runs the webhooks and the CRD. `forge` runs the binary you can see inside.

:white_check_mark: **Expect:** your five log points print when you create an object on `forge`.

Say this split plainly in the write-up. A trace that pretends one process did both is exactly the kind of unchecked claim this capstone is graded against.

## Steps

### 1. Send one apply

Apply a Pod that all three mechanisms touch. Write it as `capstone-pod.yaml`, with no memory limit, in the namespace the webhooks select. It gets mutated (gains a memory limit), then validated (it has one, so it passes):

```sh
kubectl apply -f capstone-pod.yaml -v=8
```

:white_check_mark: **Expect:** the Pod is created, it has a memory limit you didn't write, and the `-v=8` output shows the request and response.

### 2. Write the trace

Write it as an ordered list. For each stage, give: what happens, the `file:function`, the line number, and **how you confirmed it**. A confirmation is a log line you added, `-v=8` client output, an audit entry or a `debug.Stack()` frame. A citation with no confirmation isn't finished.

The stages the capstone requires:

| # | Stage | Where |
|---|---|---|
| 1 | the client builds the request | `kubectl/pkg/cmd/apply/apply.go` |
| 2 | the URL becomes a `RequestInfo` | `endpoints/filters/requestinfo.go` |
| 3 | the identity is established | `endpoints/filters/authentication.go` |
| 4 | the decision is made | `endpoints/filters/authorization.go` |
| 5 | mutating before validating | `admission/chain.go`, and [its caller](14-the-line-that-orders-the-chain.md) |
| 6 | the handler orchestrates | `endpoints/handlers/create.go` |
| 7 | the strategy prepares | `registry/rest/create.go`, `pkg/registry/core/pod/strategy.go` |
| 8 | the generic store writes | `registry/generic/registry/store.go` |
| 9 | the etcd transaction | `storage/etcd3/store.go` |

:white_check_mark: **Expect:** nine entries, each with four columns filled.

### 3. Add the two stages the table leaves out

The phase's spine talk includes two more: **APF** and the **watch fan-out**. Cite both. Find where each sits relative to stages 2 to 4. Start from `DefaultBuildHandlerChain` in `server/config.go`, and `server/filters/priority-and-fairness.go`.

:white_check_mark: **Expect:**

- APF sits **after** authentication and impersonation, and **before** authorization. Many diagrams draw it first. It can't be first, because it classifies by user.
- The watch fan-out is **not in the request path** at all. The cacher picks up the change from its own etcd watch and sends it to watchers asynchronously. The apply doesn't wait for it.

### 4. Verify every citation

Use [the archaeology standard](../../strands/source-archaeology.md#drills), against the sha you recorded in [lab 2](02-every-flag-located-in-source.md). The `cacher` split is [the known trap](../../strands/source-archaeology.md#stale-paths), and it isn't the only one. A line number copied from anywhere but your own tree is a citation you haven't made.

:white_check_mark: **Expect:** you lose two or three citations. Count that as the exercise working.

**Why:** stage 5 is the one most often wrong. The ordering isn't stated where it looks like it should be. [Lab 14](14-the-line-that-orders-the-chain.md) told you the honest citation is the caller. This is where you find out whether you wrote that down or just nodded. Stage 7 has the second trap. The line where the strategy is *invoked* and the line where its *behaviour* is defined are far apart in the tree. Citing only one is an incomplete answer.

### 5. Read it as a hostile reader

Pick the three citations a sceptic would check first. Check them again.

:white_check_mark: **Expect:** three citations re-checked, and any fixes noted.

## Takeaway

> A trace is only as good as the citations that survive checking.

## Write down

- [ ] The trace, all eleven stages.
- [ ] The output of `kubectl get validatingwebhookconfigurations,mutatingwebhookconfigurations` and the CRD's conversion stanza, as evidence of the second artifact.
- [ ] Which citations you lost in step 4, and why.

## Clean up

The phase ends here.

```sh
just tofu labs destroy
ssh hopper 'qm set 125 --memory 1536 && qm reboot 125'
```

The second line returns [`forge`](../../strands/lab-topologies.md#build-guest) to its normal 1536MB. [Module 3.1](05-hand-start-an-apiserver.md) raised it for the apiserver build, and nothing after this phase needs it. Keep the Kubernetes clone and the `GOCACHE`. [Phase 4](../../phases/04-controllers.md) reads the same tree.

??? info "Resource notes"
    **This is the phase's one deliberate re-provision, and it's a real cost.** `pair` was destroyed at [the end of module 3.5](41-3c5-an-expired-component-certificate.md) so that [k0s](42-k0s-in-one-binary.md) could be met on a clean machine rather than beside a kubeadm cluster. That's the whole point of module 3.6. Keeping `pair` alive through 3.6 would cost 5.0GB + 2.0GB + `forge` at 2560MB = 9.5GB. That's exactly [the ceiling](../../strands/lab-topologies.md#ceiling), with no margin, in a phase whose peak is already the highest in the curriculum so far.

    **The smallest change that makes the re-provision cheap** is to store each build artifact's Kubernetes manifests in `build/03-*/deploy/` as you write it, instead of pasting them from the lab files. Then the whole setup comes back with three `kubectl apply -k` commands, against images that were never deleted. Do that at [lab 18](18-the-webhook-the-apiserver-dials.md), not here.

    **The alternative considered and rejected:** running the capstone on `k0s-light`. It fails because k0s demonstrates *not* configuring the seams, and the capstone demonstrates having configured them.
