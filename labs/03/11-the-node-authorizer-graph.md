<a id="the-node-authorizer-graph"></a>
# A kubelet may read exactly the secrets its own pods use

!!! abstract "At a glance"
    **You will learn:** with `Node` in the authorization chain, a user named `system:node:<name>` in group `system:nodes` can read a Secret **only** if some pod bound to `<name>` references it. Delete that pod and the same read is refused. The permission isn't a rule. It's a path in a graph.

    **Before you start:** no topology. You need `forge`, [the running apiserver](05-hand-start-an-apiserver.md) with the audit log from [lab 6](06-a-url-becomes-a-requestinfo.md), its token file, and the `default` ServiceAccount from [lab 8](08-the-order-of-calls-in-create-go.md). No kubelet exists and none is needed. The authorizer reasons about `Node` and `Pod` *objects*, not processes.

## Why this matters

In [lab 1](01-hand-wire-the-control-plane.md) you gave the kubelet's cert `O=system:nodes`. This is what that group is for. The Node authorizer is the one authorizer that walks a graph, and you build that graph by hand here, with no scheduler. This answers [module 3.1's last reading question](../../phases/03-api-machinery.md#m3-1).

## Setup

### 1. Add a kubelet identity

Add a third user to `tokens.csv` and a context for it:

```sh
printf 's3cr3t-kubelet,system:node:nodeA,1003,"system:nodes"\n' >> ~/apiserver/tokens.csv
kubectl config set-credentials kubeletA --token=s3cr3t-kubelet
kubectl config set-context kubeletA --cluster=forge --user=kubeletA
```

:white_check_mark: **Expect:** `tokens.csv` has three lines, and `kubectl config get-contexts` lists `kubeletA`.

### 2. Put the Node authorizer in front of RBAC

Restart the apiserver ([lab 6's](06-a-url-becomes-a-requestinfo.md) command) with `--authorization-mode=Node,RBAC` in place of `--authorization-mode=RBAC`.

:white_check_mark: **Expect:** `kubectl --context=admin get ns` works again.

## Steps

### 1. Build the graph's raw material

As `admin`, create two Nodes and two Secrets:

```sh
kubectl --context=admin create -f - <<'YAML'
apiVersion: v1
kind: Node
metadata: {name: nodeA}
---
apiVersion: v1
kind: Node
metadata: {name: nodeB}
---
apiVersion: v1
kind: Secret
metadata: {name: mine, namespace: default}
stringData: {k: v}
---
apiVersion: v1
kind: Secret
metadata: {name: theirs, namespace: default}
stringData: {k: v}
YAML
```

:white_check_mark: **Expect:** four `created` lines.

### 2. Create a pod already bound to `nodeA`

There's no scheduler, so set `spec.nodeName` yourself. The pod mounts `mine` and not `theirs`:

```sh
kubectl --context=admin create -f - <<'YAML'
apiVersion: v1
kind: Pod
metadata: {name: onA, namespace: default}
spec:
  nodeName: nodeA
  containers:
    - name: c
      image: busybox
      volumeMounts: [{name: s, mountPath: /s}]
  volumes:
    - name: s
      secret: {secretName: mine}
YAML
```

:white_check_mark: **Expect:** `pod/onA created`.

:warning: **If it fails with `error looking up service account default/default`**, you skipped [lab 8's](08-the-order-of-calls-in-create-go.md) setup. Run `kubectl --context=admin create serviceaccount default` and try again.

### 3. Ask three questions as the kubelet

```sh
kubectl --context=kubeletA get secret mine   -n default
kubectl --context=kubeletA get secret theirs -n default
kubectl --context=kubeletA get node nodeB
```

:white_check_mark: **Expect:**

- `mine` is readable.
- `theirs` is `403`, ending `no relationship found between node 'nodeA' and this object`.
- `nodeB` is `403`, ending `node 'nodeA' cannot read 'nodeB', only its own Node object`.

**Why:** the Node authorizer checks reads of Node objects by name, not through the graph. That check comes from the `AuthorizeNodeWithSelectors` feature, on by default since v1.32 and GA in v1.34. Before that, any node could read every Node object.

:warning: **If all three are `403`, including `mine`**, `Node` isn't in your `--authorization-mode`. RBAC alone grants `system:nodes` nothing: the built-in `system:node` ClusterRoleBinding has no subjects.

### 4. Delete the pod and ask again

Delete the pod with no grace period, then ask the first question again at once:

```sh
kubectl --context=admin delete pod onA --force --grace-period=0
kubectl --context=kubeletA get secret mine -n default
```

:white_check_mark: **Expect:** `mine` is now `403` too.

**Why:** the permission was never granted to the user. It was derived from a relationship that no longer exists.

:warning: **Don't use a plain `kubectl delete pod onA`.** The pod is bound to a node, so a graceful delete waits for a kubelet to confirm it stopped. No kubelet is running, so `kubectl` hangs and the pod stays in the graph.

**Why it may lag:** the graph is kept up to date by informers, so the revocation is *eventually* consistent. A retry within a second or two may still succeed. That isn't a bug. It's one of the few places in the apiserver where an authorization answer depends on a cache, not just on the request.

### 5. Read the audit log

```sh
jq -r 'select(.user.username=="system:node:nodeA")
       | [.verb,.objectRef.resource,.objectRef.name,.responseStatus.code,
          .annotations["authorization.k8s.io/decision"],
          .annotations["authorization.k8s.io/reason"]] | @tsv' /tmp/audit.log
```

:white_check_mark: **Expect:** one row per question. The refusals carry the Node authorizer's reason (`no relationship found …`, `… only its own Node object`), not an RBAC rule.

**Why:** the reason tells you which authorizer in the chain answered. An allow from any authorizer ends the chain. A refusal means every authorizer had no opinion, and their reasons are joined together.

### 6. Read the graph

Read `plugin/pkg/auth/authorizer/node/graph.go`, `graph_populator.go` and `node_authorizer.go`, and answer: **which object types are vertices, which relationships are edges, and what adds or removes an edge?** Then find `destinationEdgeThreshold` and say what it's for.

:white_check_mark: **Expect:**

- Vertices: the types in `vertexTypes`, including pod, node, secret, configmap, serviceAccount, pvc and pv.
- Edges point from an object toward the node: secret → pod → node.
- The informer handlers in `graph_populator.go` add a pod's edges when it is bound to a node, and remove them when the pod is deleted.
- `hasPathFrom` walks the graph with no depth limit. `destinationEdgeThreshold` (200) is a performance shortcut: once a vertex has that many edges, the graph keeps an index of the nodes it leads to, so a check is one lookup instead of a walk.

## Takeaway

> A kubelet may read a Secret because a pod bound to its node references it. Remove the pod and the permission is gone, with no rule changed.

## Write down

- [ ] The four-row result table.
- [ ] The vertex and edge types from `graph.go`.
- [ ] A one-sentence answer to *"why may a kubelet read only its own node's secrets?"*. [The checklist wants it as a falsifiable claim](../../phases/03-api-machinery.md#checklist), with the source citation attached.

## Clean up

The pod was deleted in step 4. If it's still there, delete it with `--force --grace-period=0`, because nothing is running it. Then delete both Secrets and both Nodes:

```sh
kubectl --context=admin delete pod onA --force --grace-period=0 --ignore-not-found
kubectl --context=admin delete secret mine theirs
kubectl --context=admin delete node nodeA nodeB
```

Leave the third token in `tokens.csv`. The apiserver and etcd stay up. No topology is up.
