<a id="sample-controller-against-a-real-cluster"></a>
# The Rosetta Stone, running against a cluster you can break

!!! abstract "At a glance"
    **You will build:** `sample-controller` compiled on [`forge`](../../strands/lab-topologies.md#build-guest) and running against a live cluster, with its `Foo` CRD installed, one `Foo` created, and the `Deployment` it produced running on the worker node.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), **freshly provisioned. This is the phase's first cluster.** Provision it with [the commands in the strand](../../strands/lab-topologies.md#provision): `ssh hopper` is mandatory and `just gate` is not optional. [Kubernetes is yours to install on the guest](../../strands/lab-topologies.md#node-baseline-steps), as in [`labs/01/01`](../01/01-provision-and-kubeadm-init.md); that holds for every lab in this directory. You have read this controller and cited [its two lines](02-the-line-that-enqueues-a-key.md).

    **Keep it running:** `pair` stays up until [the capstone](34-the-capstone-writeup.md). The controller and the `Foo` stay for labs 4 and 5.

## Why this matters

You have read this controller. Now it runs, and every log line maps to a line you can point at. The test that separates a controller from a script is simple: delete what it made and watch it come back. This is the same resurrection [P1](../../phases/01-operate-shallow.md) showed from the outside when a Deployment's pods came back, and the one the Helm comparison in [the ecosystem note](../../phases/04-controllers.md#ecosystem) turns on. The difference is that you can now open the file that does it.

## Setup

### 1. Give `forge` a kubeconfig for the new cluster

```sh
ssh zain@10.10.10.125
mkdir -p ~/.kube && ssh zain@10.10.10.130 'sudo cat /etc/kubernetes/admin.conf' > ~/.kube/config
kubectl get nodes
```

:white_check_mark: **Expect:** two nodes, both `Ready`.

### 2. Build the controller from the tree you cited

Build from the tree you cited in [lab 2](02-the-line-that-enqueues-a-key.md), so the running binary and the line numbers are the same code:

```sh
cd ~/src/kubernetes/staging/src/k8s.io/sample-controller
go build -o ~/sample-controller .
```

:white_check_mark: **Expect:** no output, and a `~/sample-controller` binary.

**Why:** the staging modules carry `replace` directives to their siblings, which is why this builds in place.

:warning: **If the module graph refuses,** clone `kubernetes/sample-controller` at the tag matching your sha and build that. Same code, different packaging.

## Steps

Run every command from the `sample-controller` directory, in both sessions, so the `artifacts/` paths resolve.

### 1. Install the CRD

```sh
kubectl apply -f artifacts/examples/crd-status-subresource.yaml
kubectl api-resources --api-group=samplecontroller.k8s.io
```

:white_check_mark: **Expect:** `customresourcedefinition.apiextensions.k8s.io/foos.samplecontroller.k8s.io created`, then one row: `foos`, `samplecontroller.k8s.io/v1alpha1`, namespaced, kind `Foo`.

**Why:** use `crd-status-subresource.yaml`, as the `sample-controller` README does, not `crd.yaml`. The controller writes status with `UpdateStatus`, which needs the `/status` subresource. Without it, every status write fails with `404` and the key retries forever.

### 2. Start the controller

Start it in the foreground and keep the terminal:

```sh
~/sample-controller -kubeconfig=$HOME/.kube/config -v=2
```

:white_check_mark: **Expect:** before you create anything, `Starting Foo controller` and `Waiting for informer caches to sync`, a `Caches populated` line for each of the `Foo` and `Deployment` informers, then `Starting workers` with `count=2`, and `Started workers`.

**Why:** the `Caches populated` lines are the informers' initial LIST, done before any worker starts. [Lab 11](11-what-hassynced-actually-promises.md) is about that moment. At `-v=4` you'd also see a `Processing object` line for every existing Deployment, such as CoreDNS.

### 3. Create a `Foo`

In a second session on `forge`, create a `Foo` asking for one replica:

```sh
kubectl apply -f artifacts/examples/example-foo.yaml
kubectl get foo example-foo -o yaml
kubectl get deploy,pods -o wide
```

:white_check_mark: **Expect:**

- a `Deployment` named `example-foo` and one `nginx` pod, on the worker node;
- the controller logs `Successfully synced` for `default/example-foo`;
- `status.availableReplicas` on the `Foo` lags the Deployment for a moment, then settles at `1`.

**Why:** the status is written by a second, later reconcile, not the first one. The first reconcile creates the Deployment and records `0`. The Deployment's own status changes, the controller is told, and a later pass writes `1` through the status subresource.

### 4. Delete the Deployment, not the `Foo`

This is what separates a controller from a script:

```sh
kubectl delete deploy example-foo && sleep 5 && kubectl get deploy
```

:white_check_mark: **Expect:** the `Deployment` comes back, with a new age.

**Why:** nothing asked for it. There was no create request, no retry loop of yours, and the `Foo` never changed. The delete produced a watch event on a *Deployment*. The controller's second event handler, `handleObject`, mapped that object to its owner's key, and the same `syncHandler` ran again and found actual ≠ desired.

## Takeaway

> A controller doesn't remember what it did. It re-derives what should exist every time an event arrives, so whatever you delete comes back.

## Write down

- [ ] Nothing yet. [Lab 4](04-five-log-lines-five-stages.md) is where this run produces its artifact.

## Clean up

Leave the controller running and the `Foo` in place; [the next lab](04-five-log-lines-five-stages.md) instruments this same binary. The topology stays.

??? info "Resource notes"
    [`pair`](../../strands/lab-topologies.md#pair) at 5.0GB plus [`forge`](../../strands/lab-topologies.md#build-guest) at 1536MB is 6.5GB of [the 9.5GB ceiling](../../strands/lab-topologies.md#ceiling). That's the phase's steady state: no lab in `labs/04/` adds a node, and the only thing that grows is the number of small Go processes on `forge`. The one tight spot is [`envtest`](16-envtest-is-a-real-apiserver.md), which has its own note.
