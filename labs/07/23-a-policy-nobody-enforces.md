<a id="a-policy-nobody-enforces"></a>
# Apply a deny-all policy, watch nothing happen, and find the sentence that says it will not

!!! abstract "At a glance"
    **You will learn:** that a `NetworkPolicy` selecting every pod and permitting no ingress can be accepted by the API server, show up in `kubectl get`, be syntactically perfect, and **change nothing about which packets arrive**. And that no field anywhere in the object or the cluster reports this. Together these are the phase's third [falsifiable claim](../../phases/07-networking.md#checklist).

    **You will build:** before and after `curl` results on both nodes, four checks for a status that doesn't exist, and the claim written as one paragraph.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with `svc`'s two `web` pods spread one per node from [lab 20](20-7c1-a-partition-named-by-path.md). You need [lab 10](10-the-plugin-the-kubelet-calls.md): the pods on `.131` are wired by a plugin you wrote, which certainly does not enforce policy, so the negative result on that node is guaranteed rather than hoped for.

    **Keep it running:** the policy and the client pod stay for [lab 24](24-the-semantics-are-in-the-comments.md) and [lab 32](32-the-prediction-scored-at-the-datapath.md).

## Why this matters

This is the one place your own plugin's incompleteness is the *instrument*. The finding is operationally serious, not a curiosity: a security control that is accepted, displayed and described, but not enforced, and nothing says so. Seeing the silence for yourself is what makes the claim *NetworkPolicy needs a CNI to enforce it* stick.

## Steps

### 1. Find the sentence that says it will not

Read `network/network-policy.md` and find the sentence that says Kubernetes ships no enforcer. Quote it exactly, with the heading it sits under.

:white_check_mark: **Expect:** one quoted sentence and its heading. It is the most load-bearing sentence in the document and easy to read past, because the rest describes semantics in the confident voice of something that is implemented.

### 2. Measure the baseline

Prove connectivity works *now*, to pods on both nodes. A policy lab that starts from an unmeasured baseline proves nothing either way:

```sh
kubectl -n svc get pods -o wide
kubectl -n svc run client --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --command -- sleep 3600
kubectl -n svc exec client -- sh -c 'for ip in <web pod on .130> <web pod on .131>; do
  printf "%s " $ip; curl -s -m2 -o /dev/null -w "%{http_code}\n" http://$ip:8080/ || echo FAIL; done'
```

:white_check_mark: **Expect:** `200` from both pods.

### 3. Apply the deny-all

The canonical four lines:

```sh
kubectl -n svc apply -f - <<'YAML'
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: default-deny-ingress, namespace: svc}
spec:
  podSelector: {}
  policyTypes: [Ingress]
YAML
kubectl -n svc get networkpolicy
kubectl -n svc describe networkpolicy default-deny-ingress
sleep 5
kubectl -n svc exec client -- sh -c 'for ip in <web pod on .130> <web pod on .131>; do
  printf "%s " $ip; curl -s -m2 -o /dev/null -w "%{http_code}\n" http://$ip:8080/ || echo FAIL; done'
```

:white_check_mark: **Expect:**

- `kubectl describe` renders the rules as a friendly summary that reads exactly as it would on a cluster where the policy works.
- `200` from **both** pods, as before.

**Why both nodes:** that is the reason the pods were spread. Your plugin owns `.131`. Flannel owns `.130`, and Flannel has no policy engine either, so the policy is ignored on both. Record what you saw per node. If you ever run this on a CNI that enforces on one node only, you get the same policy enforced on one node and not the other, which is a better version of this lab and should be written up as such.

### 4. Look for the report that does not exist

```sh
kubectl -n svc get networkpolicy default-deny-ingress -o yaml | grep -c '^status:'
kubectl get --raw /apis/networking.k8s.io/v1 | jq -r '.resources[].name'
kubectl -n svc get events --field-selector involvedObject.kind=NetworkPolicy
kubectl explain networkpolicy.status 2>&1 | tail -2
```

:white_check_mark: **Expect:** four empty answers.

- `0` for `status:`.
- A resource list with `networkpolicies` and no `networkpolicies/status`.
- `No resources found` for events.
- An error from `kubectl explain` saying the field does not exist.

**Why:** the API has no vocabulary for *nobody is implementing this*. A `status` field for NetworkPolicy was drafted once; in `networking/v1/types.go` it is still there, commented out.

### 5. Compare it with admission

:white_check_mark: **Expect:** one sentence in your notes contrasting the two failure modes.

**Why:** a `ValidatingWebhookConfiguration` whose webhook is unreachable [fails loudly](../../phases/03-api-machinery.md#chaos) and can wedge a cluster. A `NetworkPolicy` with no enforcer fails **silently and permissively**. One design tells you it is broken and one does not, and the difference is not an accident: a policy engine that failed closed when absent would mean any cluster without a policy-capable CNI could serve no traffic at all.

## Takeaway

> The API server stores NetworkPolicy; only the CNI enforces it. With no enforcer, the policy fails open, and nothing in the cluster reports it.

## Write down

- [ ] The quoted sentence from the design doc, with its heading.
- [ ] The before and after `curl` results, per node.
- [ ] The four empty checks from step 4.
- [ ] The claim as one paragraph: *why NetworkPolicy needs a CNI to enforce it*, noting that the failure mode is permissive and unreported.
- [ ] The debt: **the semantics in [lab 24](24-the-semantics-are-in-the-comments.md) can't be tested until [lab 31](31-kube-proxy-replaced-by-map-lookups.md) installs something that enforces them.** That is why the next lab is a prediction, not a measurement.

## Clean up

Leave the policy and the client pod. [Lab 24](24-the-semantics-are-in-the-comments.md) adds to the policy set on paper and [lab 32](32-the-prediction-scored-at-the-datapath.md) scores the lot; deleting them now means writing them twice.

**The topology stays.**

??? info "Resource notes"
    One `agnhost` client pod, about 15 MiB.
