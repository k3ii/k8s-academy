<a id="static-pod-blip"></a>
# Chaos drill 1.C4 — move the apiserver's manifest out of the directory

!!! abstract "At a glance"
    **You will learn:** a kubelet watching a directory reconciles the control plane. You make the apiserver disappear and come back without ever running a command against it.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up. Do this drill [by hand, with no tool](../../strands/chaos.md#principle). There is no tool form, because you're moving a file, and the API server has no record of it.

## Why this matters

Everywhere else in this phase, authority runs from the API to the node. Static pods run the other way: from a file on disk to the API. You'll also learn the shape of every control-plane outage you diagnose later. The components are up, and the one thing they all talk to is not.

## Setup

### 1. Open your watchers

Open two terminals on `.130`. In the first, watch the apiserver container's creation time:

```sh
while sleep 1; do sudo crictl ps --name kube-apiserver -o json | jq -r '.containers[].createdAt'; done
```

Use the second terminal to move the file. From the Mac, also start:

```sh
kubectl get pods -n kube-system -w
```

Watch what it does when the thing that serves it dies. In a third terminal on `.130`, you can follow the kubelet:

```sh
sudo journalctl -u kubelet -f | grep -i 'static\|manifest\|kube-apiserver'
```

## Steps

### 1. Predict, in writing

Before you touch anything, write down:

- How long until the container stops?
- What does `kubectl` say while the apiserver is gone?
- What happens to the *other* two static pods?

### 2. Move the manifest aside

Start a clock as you run it:

```sh
sudo mv /etc/kubernetes/manifests/kube-apiserver.yaml /root/
```

Watch `crictl ps`, not `kubectl`. `kubectl` is about to become useless.

:white_check_mark: **Expect:** the container stops within a few seconds. Note the wall-clock time between the `mv` and the container disappearing.

**Why:** the kubelet watches the file. It doesn't poll every few minutes.

### 3. Read the `kubectl` error

```sh
kubectl get nodes
```

:white_check_mark: **Expect:** a refused connection to `:6443`. It fails like this for the whole window.

**Why:** it's a *connection* error, not an authentication or authorisation error. That difference is diagnostic.

### 4. Check the other two components

```sh
sudo crictl ps --name 'kube-controller-manager|kube-scheduler'
sudo crictl logs $(sudo crictl ps -q --name kube-controller-manager) --tail 20
sudo crictl logs $(sudo crictl ps -q --name kube-scheduler) --tail 20
```

:white_check_mark: **Expect:** both are still *running*, and their logs show repeated failures to reach the apiserver.

**Why:** this is what a component does when its only dependency is gone. It stays up and keeps failing.

### 5. Move the manifest back

Clock the return:

```sh
sudo mv /root/kube-apiserver.yaml /etc/kubernetes/manifests/
```

:white_check_mark: **Expect:** the container returns within a few seconds, with a new `createdAt`, and `kubectl` works again.

### 6. Find who owns the pod object

```sh
kubectl get pod -n kube-system -l component=kube-apiserver -o yaml | grep -A5 ownerReferences
```

:white_check_mark: **Expect:** the owner is a `Node`, not a ReplicaSet. No controller in the controller-manager owns this pod.

**Why:** the pod in the API is a *mirror* of the file, and the kubelet on that node writes it. Here authority runs from disk to API, the opposite of everything else in this phase.

### 7. Delete the mirror pod

```sh
kubectl -n kube-system delete pod -l component=kube-apiserver
kubectl -n kube-system get pod -l component=kube-apiserver
```

Keep the `crictl` watcher open while you do it.

:white_check_mark: **Expect:** the pod comes back within seconds, with a new age. The container's `createdAt` doesn't change.

**Why:** deleting the mirror doesn't touch the container, and the kubelet recreates the mirror from the file. Only the file decides. [Lab 13](13-delete-a-managed-pod.md) puts this next to a ReplicaSet's way of putting a pod back.

## Takeaway

> In a control-plane outage, the components are up and the thing they all talk to is not.

## Write down

- [ ] Your three predictions, next to the actual timings.
- [ ] One sentence on what the `ownerReferences` from step 6, and the mirror that came back in step 7, prove about who is in charge of the control plane.

## Clean up

Make sure the manifest is back in `/etc/kubernetes/manifests/`, and that `kubectl get nodes` answers before you leave. Nothing else was created. **Keep the topology up.**
