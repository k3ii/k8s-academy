<a id="the-mirror-pod-that-will-not-die"></a>
# Delete a pod through the API and watch it come back with no controller anywhere

!!! abstract "At a glance"
    **You will learn:** the kubelet accepts pods from three sources, and one of them doesn't involve the API server at all. A file on disk produces a running container plus a read-only *mirror* pod in the API. Deleting the API object can't remove the container, and the object comes back.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. The worker `.131` gets the static pod; the control plane already has four, which you compare against. You need [the sub-manager inventory](01-the-sub-managers-named.md), where the three sources were named from the design document. Here the file source becomes a file.

## Why this matters

Every kubeadm control plane runs as static pods. This lab shows why that works: the kubelet can start a pod from a file with no API server running, then report it to the API server once there is one. It's [module 6.5's](../../phases/06-kubelet-node.md#m6-5) first reading, done by hand.

## Steps

### 1. Read the file source

Read `pkg/kubelet/config/file.go` and the source merging in the same package (item 16). Answer:

- Which directory is watched, and how often is it re-read?
- How are the three sources merged into one stream of pod updates?
- [Module 6.5's question](../../phases/06-kubelet-node.md#m6-5): what makes a mirror pod different from a pod the API server owns?

:white_check_mark: **Expect:** three answers with a `file:line` each.

### 2. Find the watched directory

Don't assume it:

```sh
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/configz" | jq '.kubeletconfig.staticPodPath'
```

:white_check_mark: **Expect:** `"/etc/kubernetes/manifests"`.

### 3. Drop a static pod into it

```sh
ssh zain@10.10.10.131 'sudo tee /etc/kubernetes/manifests/hello-static.yaml >/dev/null <<EOF2
apiVersion: v1
kind: Pod
metadata:
  name: hello-static
  namespace: default
spec:
  containers:
  - name: c
    image: registry.k8s.io/pause:3.10
    resources: {requests: {memory: 16Mi}, limits: {memory: 32Mi}}
EOF2'
```

:white_check_mark: **Expect:** within seconds, `kubectl get pod hello-static-pair-worker` shows it `Running`. The node name is appended to the pod name.

### 4. Look at what appeared

```sh
kubectl get pod hello-static-pair-worker -o yaml | grep -A6 -e ownerReferences -e 'kubernetes.io/config'
kubectl get pod hello-static-pair-worker -o jsonpath='{.spec.nodeName}{"\t"}{.metadata.annotations}{"\n"}'
```

:white_check_mark: **Expect:**

- An owner reference to the **Node** `pair-worker`.
- A `kubernetes.io/config.source: file` annotation.
- A `kubernetes.io/config.mirror` annotation holding the pod's hash. That annotation is what makes it a mirror.

### 5. Try to remove it through the API

Note the UID and the container ID first, then delete the pod:

```sh
kubectl get pod hello-static-pair-worker -o jsonpath='{.metadata.uid}{"\n"}'
ssh zain@10.10.10.131 'sudo crictl ps | grep -e hello -e NAME'
kubectl delete pod hello-static-pair-worker
sleep 15; kubectl get pod hello-static-pair-worker -o jsonpath='{.metadata.uid}{"\n"}'
ssh zain@10.10.10.131 'sudo crictl ps | grep -e hello -e NAME'
```

:white_check_mark: **Expect:**

- The `DELETE` succeeds. The API server has no reason to refuse it.
- The pod is back within seconds, with a **new UID**.
- `crictl ps` shows the **same container ID** before and after.

**Why:** nothing recreated the container. The kubelet re-published a mirror for a container that never stopped.

### 6. Try to change it through the API

```sh
kubectl patch pod hello-static-pair-worker -p '{"spec":{"containers":[{"name":"c","image":"busybox:1.36"}]}}'
kubectl get pod hello-static-pair-worker -o jsonpath='{.spec.containers[0].image}{"\n"}'
ssh zain@10.10.10.131 'sudo crictl ps | grep -e hello -e NAME'
```

:white_check_mark: **Expect:** the API server accepts the patch and the mirror now says `busybox:1.36`. On the node, the same `pause` container is still running.

**Why:** **the mirror is a report, not a spec.** This is the one place in Kubernetes where writing to `spec` does nothing.

:warning: **If the patch is `Forbidden`** with "pod updates may not change fields other than…", you used `--type=merge`. A JSON merge patch replaces the whole `containers` list and drops `resources`. Use the default strategic merge patch, as above.

### 7. Remove it the only way that works

```sh
ssh zain@10.10.10.131 'sudo rm /etc/kubernetes/manifests/hello-static.yaml'
sleep 15; kubectl get pods | grep hello-static
```

:white_check_mark: **Expect:** the `grep` returns nothing, and the container is gone from `crictl ps`.

### 8. Compare with the control plane's static pods

```sh
ssh zain@10.10.10.130 'ls /etc/kubernetes/manifests/'
kubectl -n kube-system get pods -o custom-columns=NAME:.metadata.name,OWNER:'.metadata.ownerReferences[*].kind' | head -20
```

:white_check_mark: **Expect:** four manifests (`etcd`, `kube-apiserver`, `kube-controller-manager`, `kube-scheduler`), and their pods owned by a `Node`, the same shape as `hello-static`. The DaemonSet and Deployment pods are owned by other kinds.

**Why:** `kube-apiserver` is a static pod. The mechanism you just poked is what lets a control plane start with no control plane running. [P3's hand-wiring](../../phases/03-api-machinery.md#m3-1) and this file solve the same bootstrap problem.

## Takeaway

> A static pod lives in a file. Its API object is a mirror the kubelet keeps publishing, so the API can neither delete it nor change it.

## Write down

- [ ] The three attempts (delete, patch, `rm`) with their outcomes.
- [ ] The mirror's annotations and owner reference.
- [ ] One sentence on why `kubeadm` uses this source for the control plane rather than a DaemonSet.

## Clean up

The `rm` in step 7 is the clean-up. Confirm `kubectl get pods | grep hello-static` returns nothing. **The topology stays.**

??? info "Resource notes"
    One `pause` pod at 32Mi on the worker. Negligible, but **remove the manifest file in step 7**. A forgotten static pod survives every `kubectl delete` and outlives the namespace. Nothing in the API can remove it, and it confuses the next lab's node accounting.
