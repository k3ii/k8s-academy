<a id="which-flowschema-caught-the-request"></a>
# Naming the FlowSchema and priority level for a request you sent

!!! abstract "At a glance"
    **You will learn:** for any request, you can say in advance which `FlowSchema` matches it, which `PriorityLevelConfiguration` it goes to, and which flow it lands in. The apiserver returns the first two in response headers, so you can score yourself.

    **Before you start:** [the RequestInfo lab](06-a-url-becomes-a-requestinfo.md). APF matches on the same parsed request, which is why that lab comes first. This one runs on [`pair`](../../strands/lab-topologies.md#pair), continued.

## Why this matters

API Priority and Fairness (APF) decides which requests wait and which get rejected when the apiserver is busy. When a team reports `429`s or slow `kubectl`, the first question is which priority level the requests landed in. You'll learn to answer that from the request alone, and to check your answer against the headers the apiserver sends back.

## Steps

### 1. Read what is installed

Look before you change anything:

```sh
kubectl get flowschemas --sort-by=.spec.matchingPrecedence \
  -o custom-columns=NAME:.metadata.name,PREC:.spec.matchingPrecedence,PL:.spec.priorityLevelConfiguration.name,DIST:.spec.distinguisherMethod.type
kubectl get prioritylevelconfigurations \
  -o custom-columns=NAME:.metadata.name,TYPE:.spec.type,NCS:.spec.limited.nominalConcurrencyShares,RESPONSE:.spec.limited.limitResponse.type,QUEUES:.spec.limited.limitResponse.queuing.queues
```

:white_check_mark: **Expect:**

- FlowSchemas from `exempt` (precedence 1) to `catch-all` (10000). The lowest number wins.
- `global-default` at 9900 and `service-accounts` at 9000, both with distinguisher `ByUser`.
- Priority levels include `exempt` (type `Exempt`) and `workload-low`, `global-default` and `catch-all` (type `Limited`, response `Queue` or `Reject`).

### 2. Predict the FlowSchema for each request

Write your predictions before sending anything:

| Request | Sent as | Your prediction |
|---|---|---|
| `kubectl get nodes` | your admin kubeconfig | |
| `kubectl get --raw /healthz` | your admin kubeconfig | |
| `kubectl auth can-i --list` | a ServiceAccount in `default` | |
| `kubectl get pods -A` | a ServiceAccount in `default` | |
| a kubelet's node status update | `system:nodes` | |

:white_check_mark: **Expect:** five predictions, each naming a FlowSchema and a priority level.

:warning: **On kubeadm 1.29 and later**, `admin.conf` uses the group `kubeadm:cluster-admins`, not `system:masters`. Your admin is **not** exempt. Only `super-admin.conf` is.

### 3. Score yourself against the apiserver

```sh
kubectl get nodes -v=8 2>&1 | grep -i 'X-Kubernetes-PF'
kubectl get flowschemas -o json | jq -r '.items[] | "\(.metadata.uid) \(.metadata.name)"'
kubectl get prioritylevelconfigurations -o json | jq -r '.items[] | "\(.metadata.uid) \(.metadata.name)"'
```

For the ServiceAccount rows, create the ServiceAccount and impersonate it:

```sh
kubectl create sa probe
kubectl auth can-i --list --as=system:serviceaccount:default:probe -v=8 2>&1 | grep -i 'X-Kubernetes-PF'
kubectl get pods -A --as=system:serviceaccount:default:probe -v=8 2>&1 | grep -i 'X-Kubernetes-PF'
```

:white_check_mark: **Expect:**

- Two headers per request: `X-Kubernetes-Pf-Flowschema-Uid` and `X-Kubernetes-Pf-Prioritylevel-Uid`. Map them to names with the UID lists.
- Your admin's `get nodes` lands in `global-default`.
- The impersonated ServiceAccount lands in `service-accounts` → `workload-low`.
- `get pods -A` as `probe` is refused with `403`, but it still carries the headers. APF runs before authorization.

**Why:** response headers only print at `-v=8` or higher. And APF runs after impersonation, so it classifies the identity you impersonated, not the admin who sent the request.

The kubelet row you can't send yourself. Answer it from the table in step 1: `system-nodes` → `system`.

### 4. Write your own FlowSchema

Make a FlowSchema that catches exactly one thing: your admin user reading ConfigMaps. Route it to `global-default`:

```sh
kubectl config view --minify -o jsonpath='{.users[0].name}{"\n"}'   # your kubeconfig user
kubectl auth whoami                                                  # the username the apiserver sees
cat <<'EOF' | kubectl apply -f -
apiVersion: flowcontrol.apiserver.k8s.io/v1
kind: FlowSchema
metadata: {name: me-reading-configmaps}
spec:
  matchingPrecedence: 1000
  priorityLevelConfiguration: {name: global-default}
  distinguisherMethod: {type: ByUser}
  rules:
  - subjects:
    - kind: User
      user: {name: kubernetes-admin}
    resourceRules:
    - verbs: [get, list, watch]
      apiGroups: [""]
      resources: [configmaps]
      namespaces: ["*"]
EOF
kubectl get cm -v=8 2>&1 | grep -i 'X-Kubernetes-PF-Flowschema'
```

Replace `kubernetes-admin` with the username `kubectl auth whoami` printed.

:white_check_mark: **Expect:** the FlowSchema UID in the header is your new one.

**Why:** your request would otherwise match `global-default` at 9900. To win, your precedence must be **lower than 9900**, not just lower than the catch-all. 1000 is also a higher number than every system schema, up to `kube-system-service-accounts` at 900. Those still match first, so yours can't steal their traffic.

### 5. Find the matching code

Start in `staging/src/k8s.io/apiserver/pkg/util/flowcontrol/apf_filter.go`. From there, find the function that picks the FlowSchema and the one that computes the flow distinguisher. Both are in `apf_controller.go`.

:white_check_mark: **Expect:** you can answer this: when two FlowSchemas have the same `matchingPrecedence`, which wins? Is it deterministic?

### 6. Read the queue metrics

```sh
kubectl get --raw /metrics | grep -E 'apiserver_flowcontrol_(current_inqueue_requests|current_executing_requests|dispatched_requests_total)' | sort
```

:white_check_mark: **Expect:** `dispatched_requests_total` has a series per `flow_schema` and `priority_level`, including your new FlowSchema. On a quiet cluster, `current_inqueue_requests` is zero everywhere.

**Why it matters next:** the distinguisher decides whether one badly behaved client can hurt the others: by user, by namespace, or not at all. A FlowSchema with **no** distinguisher puts all its matching requests in one flow and one queue. [The drill](39-3c3-starve-an-apf-priority-level.md) uses exactly that.

## Takeaway

> APF is predictable from the request alone: identity, verb, resource and path. The apiserver tells you its answer in two headers.

Some traffic is exempt from queueing. `/healthz` and `system:masters` are exempt for a bootstrapping reason, not a fairness one: you must always be able to check health and fix the cluster.

## Write down

- [ ] The prediction table with your scores.
- [ ] Your FlowSchema and why you chose its precedence.
- [ ] Which identity APF matched when you impersonated.
- [ ] Which of your identities is exempt on this cluster, and which isn't.
- [ ] The same-precedence answer from step 5.

??? question "Check yourself"
    Two FlowSchemas both have `matchingPrecedence: 500` and both match a request. Which one wins?

    ??? success "Answer"
        The one whose name sorts first alphabetically. The controller sorts by precedence, then by name, so the result is deterministic.

## Clean up

```sh
kubectl delete flowschema me-reading-configmaps
kubectl delete sa probe
```

Leave the built-in FlowSchemas alone. The apiserver re-creates them if deleted, but it treats the mandatory ones and the suggested ones differently. This isn't the lab to find that out.

**Keep `pair` running.** [The drill](39-3c3-starve-an-apf-priority-level.md) is next and needs the built-in configuration intact.
