<a id="the-prediction-scored-at-the-datapath"></a>
# Ten predictions opened, scored, and each miss traced to the comment that would have prevented it

!!! abstract "At a glance"
    **You will build:** [lab 24's](24-the-semantics-are-in-the-comments.md) sealed table, checked out of git unmodified and scored row by row against a cluster that can now enforce policy. You add a third column: **which component gave the answer** — the API server, Cilium's policy engine, or the kernel's connection tracker.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, on Cilium with kube-proxy gone. You need [lab 24](24-the-semantics-are-in-the-comments.md) for the predictions and [lab 31](31-kube-proxy-replaced-by-map-lookups.md) for the enforcer. This lab also settles [lab 23's](23-a-policy-nobody-enforces.md) open question: what the deny-all does once something reads it.

    **Keep it running:** the `pol` and `pol-other` namespaces and their pods. [Drill 7.C4](33-7c4-a-policy-that-reads-correct.md) uses exactly this arrangement.

## Why this matters

The attribution column is the point. A semantics table with no attribution reads as though Kubernetes decided all ten rows, and it decided fewer than half. Scoring against sealed predictions also tests whether you read the field comments well, which is a skill that only shows when the answer wasn't available to peek at.

## Setup

### 1. Open the envelope, and don't edit it

```sh
cd ~/src/k8s-academy && git show <the lab-24 commit>:journal/p7-policy-predictions.md
kubectl create ns pol && kubectl label ns pol team=x
kubectl create ns pol-other
kubectl -n pol create deployment b --image=registry.k8s.io/e2e-test-images/agnhost:2.47 -- /agnhost netexec --http-port=8080
kubectl -n pol expose deployment b --port=8080
kubectl -n pol run a --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --labels app=a --command -- sleep 3600
kubectl -n pol-other run a --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --labels app=a --command -- sleep 3600
CIL=$(kubectl -n kube-system get pod -l k8s-app=cilium -o name \
  --field-selector spec.nodeName=$(kubectl -n pol get pod a -o jsonpath='{.spec.nodeName}'))
kubectl -n kube-system exec $CIL -- cilium-dbg endpoint list | head
```

:white_check_mark: **Expect:** the committed table printed unchanged, three pods `Running`, and the `pol` pods in Cilium's endpoint list.

**Why `$CIL`:** endpoints, endpoint ids and policy maps belong to the agent on the pod's own node. `exec ds/cilium` picks any agent, which may be the wrong node.

Score into a **copy**. The committed file is evidence and stays as written, including rows that turn out wrong. A prediction quietly corrected after the fact teaches nothing on the second reading.

### 2. Instrument first

Every result needs a witness other than `curl`:

```sh
kubectl -n kube-system exec $CIL -- cilium-dbg monitor --type drop &
kubectl -n kube-system exec $CIL -- cilium-dbg endpoint list -o json | \
  jq -r '.[] | [.status."external-identifiers"."pod-name", .status.policy.realized["policy-enabled"]] | @tsv'
```

:white_check_mark: **Expect:** the monitor running in the background, and each `pol` pod listed with `none`.

**Why:** `policy-enabled` per endpoint is the most useful field in this lab. It's `none` until something selects the pod, then it names the directions. It's [lab 24's](24-the-semantics-are-in-the-comments.md) first comment turned into an observable field.

## Steps

Apply the manifests your predictions were about, one at a time. After each, run the traffic, read the monitor, and read `policy-enabled` again. Three rows need care.

### 1. Rows 5 and 6: one peer with two selectors, then two peers

Rows 5 and 6 ask about pod `a` in a namespace **without** `team: x`. Remove the label from `pol` for this step, so `pol/a` is that pod:

```sh
kubectl label ns pol team-
kubectl -n pol apply -f - <<'YAML'
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: and-form}
spec:
  podSelector: {matchLabels: {app: b}}
  ingress:
  - from:
    - podSelector: {matchLabels: {app: a}}
      namespaceSelector: {matchLabels: {team: x}}
YAML
kubectl -n pol exec a -- curl -sS -m3 -o /dev/null -w '%{http_code}\n' http://b:8080/hostname
kubectl -n pol-other exec a -- curl -sS -m3 -o /dev/null -w '%{http_code}\n' http://b.pol:8080/hostname
# then the same file with a `- ` before namespaceSelector, and both requests again
kubectl label ns pol team=x
```

:white_check_mark: **Expect:**

- **One peer (AND), row 5:** both requests time out. `pol/a` matches the pod selector, but its namespace lacks `team: x`.
- **Two peers (OR), row 6:** `pol/a` gets `200`. A `podSelector` alone in a peer selects pods in the policy's own namespace, whatever its labels. `pol-other/a` still times out: it isn't in `pol`, and `pol-other` has no `team: x`.

**Why:** the two forms differ only for traffic one peer matches and the other doesn't. Pick the wrong client and they look identical, which is how this mistake survives review.

### 2. Row 7: what the API server does to omitted `policyTypes`

```sh
kubectl -n pol apply -f - <<'YAML'
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: egress-only}
spec:
  podSelector: {matchLabels: {app: a}}
  egress:
  - to: [{podSelector: {matchLabels: {app: b}}}]
YAML
kubectl -n pol get netpol egress-only -o jsonpath='{.spec.policyTypes}{"\n"}'
```

:white_check_mark: **Expect:** `["Ingress","Egress"]`, **filled in by the API server's defaulting**.

**Why:** when `policyTypes` is omitted, the default is always `Ingress`, plus `Egress` if there are egress rules (`SetDefaults_NetworkPolicy` in `pkg/apis/networking/v1/defaults.go`). So `a`'s ingress *is* now restricted, with no ingress rules: nothing may connect to `a`. This row could have been scored at [lab 24](24-the-semantics-are-in-the-comments.md) with no enforcer at all. One of the ten was never a datapath question.

### 3. Row 8: a name, under an egress policy that says nothing about DNS

```sh
kubectl -n pol exec a -- curl -sS -m3 http://b:8080/hostname; echo "exit=$?"
kubectl -n pol exec a -- curl -sS -m3 http://<b-pod-ip>:8080/hostname; echo "exit=$?"
kubectl -n kube-system exec $CIL -- cilium-dbg monitor --type drop --related-to <a's endpoint id>
```

:white_check_mark: **Expect:** **the name fails and the address succeeds**, with a drop event naming port 53.

**Why:** the egress policy allows `b` and nothing else, so `a` can't reach CoreDNS. That's the whole of [lab 26](26-7c2-it-was-dns.md), arriving from a policy that mentions neither DNS nor CoreDNS. Nothing in the manifest is wrong. It's the single most common NetworkPolicy outage, and producing it once on purpose is worth more than the rule that prevents it.

### 4. Score every row and attribute it

:white_check_mark: **Expect:**

- **Row 4** is answered by **conntrack, not by policy**. The reply to an allowed connection is allowed because the connection is tracked, not because a rule permits it.
- **Row 10** is answered by neither the API nor the comments, but by **Cilium's identity model**, where host traffic carries a reserved identity.

**Why:** those two rows are where the "which component answered" column earns its place.

## Gate

Every row scored against the committed text, and **every miss carries the citation that would have prevented it**: a field comment, a line of `network-policy.md`, or "no document says this; it's the enforcer's choice". That third answer is legitimate for at most two rows, and naming *which* two is the real result of the lab.

:white_check_mark: **Expect:** ten scored rows, each miss with its citation.

## Takeaway

> Of ten NetworkPolicy questions, the API server answers some, conntrack answers some, and only the rest are the enforcer's. A semantics table without that column is misattributed.

## Write down

- [ ] The scored ten-row table with the attribution column.
- [ ] The two rows nothing documents.
- [ ] The one-sentence AND-vs-OR rule from [lab 24](24-the-semantics-are-in-the-comments.md), confirmed or corrected against the measurement. That's [the checklist's](../../phases/07-networking.md#checklist) policy item, and [drill 7.C4](33-7c4-a-policy-that-reads-correct.md) is about to test whether you can apply it under a false impression.

## Clean up

```sh
kubectl -n pol delete netpol --all
kubectl -n kube-system exec $CIL -- cilium-dbg endpoint list -o json | jq -r '.[].status.policy.realized["policy-enabled"]' | sort | uniq -c
kill %1
```

Every endpoint must be back to `none` before you move on. [Drill 7.C4](33-7c4-a-policy-that-reads-correct.md) diagnoses a policy that reads correct, and a leftover policy from this lab would make it diagnosable by accident. Check `pol` still carries `team=x`. Keep the `pol` and `pol-other` namespaces and the pods. **The topology stays.**

??? info "Resource notes"
    Two namespaces, three small pods. `cilium monitor` is a stream, not a workload: leave it running only while you need it. No change to the tenancy [lab 31](31-kube-proxy-replaced-by-map-lookups.md) settled.
