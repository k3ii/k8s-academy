<a id="adminnetworkpolicy-read-and-banked"></a>
# Three rules NetworkPolicy cannot express, each written in the API that can — and then banked

!!! abstract "At a glance"
    **You will learn:** the cluster-scoped policy tiers that [KEP-2091](../../strands/source-reading.md#area-5-networking) introduced as `AdminNetworkPolicy` and `BaselineAdminNetworkPolicy`, and that the `network-policy-api` project now ships as one type, `ClusterNetworkPolicy`, with an Admin tier and a Baseline tier.

    **You will build:** three `ClusterNetworkPolicy` manifests, each paired with **the NetworkPolicy attempt at the same rule and the sentence saying why it doesn't hold**. You write them here and apply them in [P10](../../phases/10-security.md#m10-2). Nothing is installed in this lab, and that is deliberate.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, but this lab touches it once, for a negative result; otherwise it is reading. You need [lab 24](24-the-semantics-are-in-the-comments.md): the gap this API fills is exactly the semantics you predicted there.

## Why this matters

In NetworkPolicy, **selection implies deny-all-else and every rule is an allow**. So a policy author can widen but never narrow, and a cluster admin can't bound them. Some rules a real cluster needs simply can't be written that way. Writing three of them in the API that can, next to the NetworkPolicy that fails, is the clearest way to see the gap, and it is [CKS](../../phases/10-security.md) material that P10 will apply.

## Steps

### 1. Read KEP-2091 for six answers

Read the goals and the API before the examples; the examples make more sense once the tiers are clear.

| Read | Answer from it |
|---|---|
| The motivation section | Which of the three roles it names (cluster admin, namespace owner, application developer) does NetworkPolicy serve, and what does it give the other two? |
| `AdminNetworkPolicy` `spec.priority` | Does the lower or the higher number win, and what is the range? |
| The three actions | What does **`Pass`** do that neither `Allow` nor `Deny` can, and which tier does it hand the decision to? |
| `BaselineAdminNetworkPolicy` | Why was it a **singleton with a fixed name and no priority**, and where in the evaluation order does it sit relative to NetworkPolicy? |
| The `subject` field | How does it differ from NetworkPolicy's `podSelector`, and what does that difference make possible for a namespace that doesn't exist yet? |
| `egress.to` peers | Which peer types exist here that NetworkPolicy has no equivalent for? |

:white_check_mark: **Expect:** six written answers, and the evaluation order as **one line** in your notes: **ANP by priority → NetworkPolicy → BANP**, with `Pass` as the only way down a tier and no way back up. That line is the whole API.

### 2. Read what the API became

The KEP describes the design. The current API is in the `network-policy-api` repository, `apis/v1beta1/clusternetworkpolicy_types.go`. Read the `Tier`, `Priority` and action comments, and map each KEP term to its current name.

:white_check_mark: **Expect:** a small mapping table:

| KEP-2091 | `ClusterNetworkPolicy`, `policy.networking.k8s.io/v1beta1` |
|---|---|
| `AdminNetworkPolicy` | `spec.tier: Admin` |
| `BaselineAdminNetworkPolicy` (singleton, no priority) | `spec.tier: Baseline`, any name, with a priority |
| `Allow` / `Deny` / `Pass` | `Accept` / `Deny` / `Pass` |
| `ports` | `protocols` |
| `priority` 0–1000, lower wins | the same, within each tier |

**Why:** the project merged the two types into one in v0.2.0, then graduated it to `v1beta1` in v0.3.0. The evaluation order did not change; only the spelling did. The singleton question in step 1 is now history, and knowing *why* it was a singleton still explains what Baseline is for.

### 3. Write the three rules

For each rule, write the `ClusterNetworkPolicy`, then the closest NetworkPolicy, then one sentence on how that NetworkPolicy fails:

1. **A guardrail a namespace owner cannot override.** No pod in the cluster may reach `10.10.10.0/24` on port 22, whatever any namespace's own policies say. The NetworkPolicy attempt fails for a reason about *who can create objects in which namespace*, not about selectors.
2. **A default a namespace owner *can* override.** Ingress from outside a namespace is denied unless that namespace's own NetworkPolicy allows it. This one needs the Baseline tier rather than Admin, and saying why is the lab.
3. **An always-allow that survives every deny.** Every pod may reach the cluster DNS service, at a priority nothing else can outrank. Note which of [lab 24's](24-the-semantics-are-in-the-comments.md) ten rows this makes unnecessary to worry about. This rule is the single most common thing hand-written into every NetworkPolicy in a real cluster.

:white_check_mark: **Expect:** three manifests, three failed NetworkPolicy attempts and three sentences.

- Rule 1 is `tier: Admin` with an egress `Deny` to `networks: ["10.10.10.0/24"]` on TCP 22.
- Rule 2 is `tier: Baseline`.
- Rule 3 is `tier: Admin` with an `Accept` at priority `0`, ordered above any deny.

### 4. Confirm the API is absent

This isn't a formality; it establishes what "banked" means:

```sh
kubectl api-resources --api-group=policy.networking.k8s.io
kubectl explain clusternetworkpolicy 2>&1 | head -3
kubectl get crd | grep -iE 'networkpolic|clusternetworkpolicies'
```

:white_check_mark: **Expect:** an empty list, an error that the resource type doesn't exist, and no matching CRD. Chaos Mesh's and MetalLB's CRDs are installed, but none of them matches.

**Why:** `ClusterNetworkPolicy` is **not a built-in type**. It lives out of tree in the `network-policy-api` project, ships as CRDs, and is implemented by CNIs rather than by Kubernetes. That is the same shape as NetworkPolicy itself one layer up, and it is why [lab 23's](23-a-policy-nobody-enforces.md) finding generalises instead of being a quirk.

## Takeaway

> NetworkPolicy lets a namespace widen but never narrow. The cluster-scoped tiers add an Admin layer above it and a Baseline below it, and like NetworkPolicy they do nothing until a CNI enforces them.

## Write down

- [ ] The three manifests and the three failed NetworkPolicy attempts.
- [ ] The evaluation-order line, and the KEP-to-`ClusterNetworkPolicy` mapping.
- [ ] One sentence naming which of the three roles from the motivation section each tier serves. That table is what [P10](../../phases/10-security.md#m10-2) picks up: it arrives there as three manifests to apply against an enforcer, not as an API to meet for the first time.

## Clean up

Nothing was created.

**The topology stays.** This is the last lab that uses it before module 7.5 turns to the kernel. [Lab 28](28-a-counter-loaded-attached-read-detached.md) opens by re-checking [the lockstep](02-the-kernel-both-sides-must-share.md) in one line, and needs both of this cluster's nodes and [`forge`](../../strands/lab-topologies.md#build-guest) still standing.

??? info "Resource notes"
    Three `kubectl` reads against a cluster that is already up. Nothing added.
