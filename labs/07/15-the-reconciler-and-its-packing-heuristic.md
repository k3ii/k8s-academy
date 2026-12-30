<a id="the-reconciler-and-its-packing-heuristic"></a>
# The first debt repaid: `reconciler.go`, cited, against the packing you already watched

!!! abstract "At a glance"
    **You will build:** the pod-to-endpoint mapping behind `staging/src/k8s.io/endpointslice/reconciler.go`, cited as `file:line`, **verified live** on the commit your clone is at, and matched against the four changes you recorded in [lab 5](05-make-the-packing-visible.md). This is the first of [P6's three owed citations](../../phases/06-kubelet-node.md#capstone).

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. Reading is on `forge`, with one confirmation run on the cluster. You need [lab 5](05-make-the-packing-visible.md): its `--max-endpoints-per-slice=5` is still in place, and its observations are the evidence you check this reading against. [Lab 14](14-the-model-files-before-the-machine.md) gives you the consumer's side of the same data.

## Why this matters

`reconciler.go` is 28 KB and the most readable substantial piece of networking code in the tree. That is why it is the one place in this phase where reading a whole file is the right call. In lab 5 you watched what it does; here you find the lines that do it.

## Steps

### 1. Read the file for four things

Come out with each as a `file:line`. Some of the helpers `reconciler.go` calls live next to it in `utils.go`, in the same directory:

| Find | The question it settles |
|---|---|
| where a `*v1.Pod` becomes a `discovery.Endpoint` | which pod fields become which endpoint fields, and where `Ready`/`Serving`/`Terminating` are computed rather than copied |
| the function that decides **which existing slice** a new endpoint goes into | your change A: one slice touched, two untouched |
| whatever the code calls the "leave it partly full" decision | your change B: a slice left below the limit rather than repacked |
| where the limit itself is read | that the flag you set is read here and not in the controller |

:white_check_mark: **Expect:** four `file:line` citations. The pod-to-endpoint conversion and the slice-picking helper are in `utils.go`, called from `reconciler.go`.

### 2. Verify the citations against the commit

Don't trust them, [check them to P2's standard](../../strands/source-archaeology.md#drills). These are staging-repo paths that move between releases, and the phase's own capstone says a copied line number rots fast:

```sh
ssh zain@10.10.10.125
cd ~/src/kubernetes && git log -1 --format='%H %ci'
kubectl version -o json | jq -r '.serverVersion.gitVersion'
git describe --tags --abbrev=0
```

:white_check_mark: **Expect:** a commit hash and a tag for the clone, and a server version for the cluster.

:warning: **If the clone and the cluster are not the same minor version,** say so in the write-up beside every line number. `reconciler.go` moved into staging under KEP-3685 precisely so that other projects could vendor it, so it moves.

### 3. Score the four changes against the code

For each of A to D from [lab 5](05-make-the-packing-visible.md), name the function that produced the outcome you recorded, and mark the row *explained* or *unexplained*:

```sh
kubectl create ns pack2
kubectl -n pack2 create deployment idle --image=registry.k8s.io/pause:3.10 --replicas=13
kubectl -n pack2 expose deployment idle --port=80
kubectl -n pack2 get endpointslice -o json | jq -c '.items[]|{n:.metadata.name,count:(.endpoints|length)}'
kubectl -n kube-system logs -l component=kube-controller-manager --tail=40 | grep -i endpointslice
```

:white_check_mark: **Expect:** three slices for thirteen endpoints, and four rows marked. Expect one row to be harder to explain than the others.

**Why:** whichever row it is, the honest write-up says *unexplained* with the counts attached, rather than reaching for a plausible function name. That distinction is what makes the citation checkable.

### 4. Delete a slice by hand

This is the one observation the reading predicts and lab 5 did not produce. Watch the reconciler notice that its own output is missing:

```sh
kubectl -n pack2 delete endpointslice <one of the three>
sleep 3; kubectl -n pack2 get endpointslice -o json | jq -c '.items[]|{n:.metadata.name,count:(.endpoints|length)}'
```

:white_check_mark: **Expect:** a *new* slice with a new name, not the old one recreated, the surviving slices untouched, and the total back to thirteen endpoints.

**Why:** this is level-triggered reconciliation on an object whose name is generated. The reconciler doesn't remember what it created. It compares what exists to what should exist. That is the same shape as [P4's controllers](../../phases/04-controllers.md) and as your own `CHECK` in [lab 8](08-add-and-del-that-cnitool-accepts.md).

## Takeaway

> The EndpointSlice reconciler doesn't remember its slices; it compares what exists to what should exist, and packs new endpoints into existing slices before it makes new ones.

## Write down

- [ ] The four `file:line` citations, with the commit they were read at.
- [ ] The four changes, each marked explained or unexplained.
- [ ] The sentence P6 asked for, *the EndpointSlice reconciler removes the endpoint*, now with a line number under it. One debt down, two to go ([lab 16](16-a-clusterip-followed-to-its-kube-sep.md) and [lab 18](18-the-tracker-between-two-syncs.md)).

## Clean up

Clean up, and **put the control-plane flag back**, because everything from [lab 16](16-a-clusterip-followed-to-its-kube-sep.md) onward should see a default cluster:

```sh
kubectl delete ns pack2 --wait=true
ssh zain@10.10.10.130 'sudo cp /root/kcm.yaml.orig /etc/kubernetes/manifests/kube-controller-manager.yaml'
sleep 20
kubectl -n kube-system get pod -l component=kube-controller-manager \
  -o jsonpath='{.items[0].spec.containers[0].command}' | tr ',' '\n' | grep -c max-endpoints    # must be 0
```

:white_check_mark: **Expect:** `0`. **The topology stays.**

??? info "Resource notes"
    Thirteen `pause` pods again, under 50 MiB, on the worker. They get their addresses from **your** CNI plugin now, which is a quiet piece of evidence for [lab 10](10-the-plugin-the-kubelet-calls.md) that costs nothing to collect.
