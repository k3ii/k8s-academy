<a id="the-semantics-are-in-the-comments"></a>
# Ten policy questions answered from the type comments, sealed, and scored eight exercises later

!!! abstract "At a glance"
    **You will build:** a ten-row prediction table, written from the comments in `staging/src/k8s.io/api/networking/v1/types.go` and from `network-policy.md`. You commit it to the repository **before** anything can enforce it, and [lab 32](32-the-prediction-scored-at-the-datapath.md) scores it against Cilium. The value is in the sealing: a semantics table written after the cluster has answered is a transcript, not a prediction.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued and idle. Nothing here is applied. You need [lab 23](23-a-policy-nobody-enforces.md), which showed that this cluster cannot answer any of these questions yet, and that the API accepts every manifest below whether or not it means what you think.

## Why this matters

This mirrors [P3's reinvocation prediction](../../phases/03-api-machinery.md#m3-4), written in one lab and scored eight later, for the same reason: **the normative semantics are the field comments**. Reading them well is a skill that only shows when the answer is not yet available to peek at. Two of the rows below are the most common NetworkPolicy mistake in production, and the commit is what stops you quietly fixing them later.

## Steps

### 1. Read the comments that carry the semantics

Read the `NetworkPolicy` types and their comments in full. The file is 37 KB, but the policy types are a small part of it, so **navigate by type name**. Then read `network/network-policy.md` for intent. Five comments carry the whole semantics, and each is a sentence or two:

- what happens to a pod the moment **any** policy selects it, per direction;
- how multiple policies selecting the same pod combine;
- how multiple rules within one policy combine;
- how the peers **within a single `from` element** combine;
- what `policyTypes` does when it is omitted and an `egress` block is present.

:white_check_mark: **Expect:** five short quotes in your notes, one per bullet, each with the type it belongs to.

### 2. Answer all ten

`ALLOW` or `DENY`, plus one clause of reasoning. No cluster, and no guessing at implementation behaviour: every answer must be defensible from a comment.

| # | Scenario | Prediction |
|---|---|---|
| 1 | Namespace has [lab 23's](23-a-policy-nobody-enforces.md) deny-all-ingress. Pod `a` → pod `b` on port 8080. | |
| 2 | Same, plus a second policy selecting `b` that allows ingress from `app=a`. Pod `a` → `b`. | |
| 3 | Same as 2. Pod `b` → pod `a`. | |
| 4 | Same as 2, and `b` replies to `a`'s established connection. | |
| 5 | A policy on `b` with `from: [{podSelector: {matchLabels: {app: a}}, namespaceSelector: {matchLabels: {team: x}}}]`: **one list element, two selectors**. Pod `a` in a namespace **without** `team: x` → `b`. | |
| 6 | The same two selectors as **two separate list elements**. Same traffic. | |
| 7 | A policy with `egress` rules and **`policyTypes` omitted entirely**. Does the pod's *ingress* become restricted? | |
| 8 | A pod restricted by egress policy, allowed to reach `app=web` pods, calls `http://web.svc/` **by name**. | |
| 9 | A policy with `ingress: [{ports: [{port: 8080}]}]` and no `from` at all. Traffic from anywhere on 8080. | |
| 10 | A policy selecting `b`, and traffic arriving from a pod with `hostNetwork: true` on the same node. | |

:white_check_mark: **Expect:** ten answers, each with a reason. Rows 3, 4 and 7 are easier than they look; rows 5, 6 and 9 are harder.

**Why rows 5 and 6 matter:** they are the classic mistake, and the reason this table exists. The same two selectors, the same intent in English, and two different answers.

**Why rows 8 and 10 are different:** row 8 is the second most expensive mistake in practice, and its answer is not in the `NetworkPolicy` comments at all. It depends on *where* in the datapath the policy is evaluated relative to the Service DNAT, so you cannot fully defend it yet. **Predict it anyway and mark it as reasoned, not cited.** Row 10's answer is implementation-defined in the same way. [Lab 32](32-the-prediction-scored-at-the-datapath.md) is where that reasoning is tested.

### 3. Record where comments conflict

:white_check_mark: **Expect:** at least one row where two comments seem to conflict.

**Why:** when that happens, the tie-break is `network-policy.md`'s statement of intent. **Which comment you had to fall back on is worth recording.** It is a fact about how well the type documents itself.

### 4. Seal it

The commit is the mechanism; without it, the table is editable:

```sh
ssh zain@10.10.10.125
cd ~/src/k8s-academy
$EDITOR journal/p7-policy-predictions.md
git add -A && git commit -m "P7: NetworkPolicy semantics predicted before any enforcer exists" && git push
git log -1 --format='%H %ci'
```

:white_check_mark: **Expect:** one commit hash and timestamp. Write the hash into your notes; [lab 32](32-the-prediction-scored-at-the-datapath.md) opens by checking it out.

## Takeaway

> The NetworkPolicy semantics are in the field comments. A prediction only counts if it is committed before anything can answer it.

## Write down

- [ ] The ten predictions, each with a one-clause reason, and rows 8 and 10 marked as reasoned.
- [ ] The commit hash.
- [ ] **The AND-vs-OR rule stated correctly in one sentence.** It is [a checklist item](../../phases/07-networking.md#checklist) in its own right, and should be a sentence you'd be happy to have quoted back at you.

## Clean up

Nothing was created. The deny-all from [lab 23](23-a-policy-nobody-enforces.md) stays in place.

**The topology stays.** [Lab 25](25-a-name-resolved-in-five-hops.md) turns to DNS, which is where this phase's failures actually live.

??? info "Resource notes"
    Reading and one git commit. Nothing added.
