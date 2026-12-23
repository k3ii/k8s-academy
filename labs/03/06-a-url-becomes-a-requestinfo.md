<a id="a-url-becomes-a-requestinfo"></a>
# Six URLs, predicted before they are parsed

!!! abstract "At a glance"
    **You will learn:** from `requestinfo.go` alone you can predict `{verb, apiGroup, apiVersion, resource, subresource, namespace, name}` for any URL the apiserver serves. That includes the two that don't break down the way the path suggests.

    **Before you start:** no topology. You need `forge` with the etcd and apiserver from [lab 5](05-hand-start-an-apiserver.md), still running.

    **Keep it running:** leave the audit log on. [Lab 7](07-rejected-at-authorization-not-admission.md) and [lab 11](11-the-node-authorizer-graph.md) read it.

## Why this matters

Turning the URL into a `RequestInfo` is the first thing the handler chain does with a request. Authorization and API Priority and Fairness both take the `RequestInfo` as input, which is why it comes first. This answers [module 3.1's first filter question](../../phases/03-api-machinery.md#m3-1). It's also the first stage of [the capstone trace](45-the-capstone-trace.md), and the only stage that is pure parsing.

## Setup

### 1. Turn on the audit log

The audit log records, field by field, what the apiserver decided about each request. Write a policy that logs metadata for everything:

```sh
cat > ~/apiserver/audit-policy.yaml <<'YAML'
apiVersion: audit.k8s.io/v1
kind: Policy
rules:
  - level: Metadata
YAML
```

Stop the apiserver, then start it again with [lab 5's](05-hand-start-an-apiserver.md) flags plus the two audit flags:

```sh
pkill -f 'kube-apiserver --etcd-servers' ; sleep 2
~/kube-apiserver \
  --etcd-servers=http://127.0.0.1:2379 \
  --service-account-key-file=$HOME/apiserver/sa.pub \
  --service-account-signing-key-file=$HOME/apiserver/sa.key \
  --service-account-issuer=https://kubernetes.default.svc.cluster.local \
  --token-auth-file=$HOME/apiserver/tokens.csv \
  --authorization-mode=RBAC \
  --cert-dir=$HOME/apiserver/certs \
  --bind-address=127.0.0.1 \
  --secure-port=6443 \
  --audit-policy-file=$HOME/apiserver/audit-policy.yaml \
  --audit-log-path=/tmp/audit.log \
  --v=4 >/tmp/apiserver.log 2>&1 &
```

:white_check_mark: **Expect:** `kubectl get ns` works again after a few seconds, and `/tmp/audit.log` starts filling with JSON lines.

Later labs say "restart the apiserver". They mean this command, with whatever flag that lab changes.

## Steps

### 1. Read the parser

Read `staging/src/k8s.io/apiserver/pkg/endpoints/filters/requestinfo.go`. Then, in `staging/src/k8s.io/apiserver/pkg/endpoints/request/requestinfo.go`, read the `NewRequestInfo` method. Answer two questions from it before you run anything:

- Which path prefixes make a request a **resource** request? What is anything else, and what is `RequestInfo.Path` set to?
- Where does the HTTP method become a `Verb`? Which verbs need more than the method to decide?

:white_check_mark: **Expect:**

- Only `/api` and `/apis` paths with enough segments are resource requests. Everything else is non-resource, and `Path` keeps the raw URL path.
- The method is lowercased into a starting verb (`POST` becomes `create`, `PUT` becomes `update`, and so on). `list`, `watch` and `deletecollection` are decided later, from whether the URL names an object and from the query.

### 2. Predict all seven fields

Write your prediction for each URL **before** you send it:

```
GET  /api/v1/namespaces/default/pods
GET  /api/v1/namespaces/default/pods/probe/log
GET  /apis/apps/v1/deployments
GET  /api/v1/namespaces/default/pods?watch=true
GET  /healthz
GET  /api/v1/namespaces/kube-system
```

:white_check_mark: **Expect:** a six-row table with seven fields per row.

**Why:** the fifth is a trap and the sixth is a better one. `namespaces` is a resource that lives at cluster scope, so `RequestInfo.Namespace` for the sixth isn't the obvious answer, twice over.

### 3. Send them and read the audit log

```sh
for p in /api/v1/namespaces/default/pods \
         /api/v1/namespaces/default/pods/probe/log \
         /apis/apps/v1/deployments \
         /healthz \
         /api/v1/namespaces/kube-system ; do
  kubectl get --raw "$p" >/dev/null 2>&1
done
kubectl get --raw '/api/v1/namespaces/default/pods?watch=true' &  sleep 2; kill %1

jq -r '[.verb, .objectRef.apiGroup, .objectRef.apiVersion, .objectRef.resource,
        .objectRef.subresource, .objectRef.namespace, .objectRef.name,
        .requestURI] | @tsv' /tmp/audit.log
```

:white_check_mark: **Expect:** each request appears more than once, one line per audit stage (`RequestReceived`, then `ResponseComplete`). The pod named `probe` doesn't exist, so the `log` request returns `404`, but it is still parsed and logged. Your predictions are right for four of the six. The two that aren't:

- **`?watch=true` gives `verb: watch`, not `list`.** The query parameter decides, not the method. A `GET` without a name becomes `list` or `watch` right here in the parser.
- **`/healthz` has no `objectRef` at all.** It's non-resource, and the path carries its identity. RBAC rules for it go in `nonResourceURLs`, a separate stanza. That's why a ClusterRole granting `get` on every resource still can't grant `/healthz`.

**Why:** `/api/v1/namespaces/kube-system` shows `resource: namespaces`, `name: kube-system` and `namespace: kube-system`. The namespace field is filled in even though this is a cluster-scoped read, because the parser sets it from the path segment after `namespaces`. If you predicted an empty namespace, read the method again. The reason is one branch, and it's worth being wrong about once.

## Takeaway

> The verb on a request is the parser's decision, not the HTTP method. `list` and `watch` are made up from the path and the query.

## Write down

- [ ] The six-row table, with your prediction and the audit log's answer side by side.
- [ ] The `file:function` you predicted from.
- [ ] One sentence on where `watch` comes from.

## Clean up

You can delete `/tmp/audit.log` and drop the two audit flags if you don't want them for the rest of the module. Keep them: [lab 7](07-rejected-at-authorization-not-admission.md) reads the same log. The apiserver and etcd stay up. No topology is up.
