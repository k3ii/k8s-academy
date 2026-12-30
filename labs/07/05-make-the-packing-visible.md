<a id="make-the-packing-visible"></a>
# Shrink the slice limit to five and watch the packing heuristic do its job

!!! abstract "At a glance"
    **You will build:** KEP-752's write-amplification arithmetic worked for one concrete cluster size, and a live record of slice packing at a limit small enough to see: `--max-endpoints-per-slice=5`, thirteen endpoints, and **how many slices were rewritten** by each of four changes.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [lab 4](04-eleven-kilobytes-of-endpointslice.md) for the object's shape.

    **Keep it running:** `--max-endpoints-per-slice=5` on the controller manager. [Lab 15](15-the-reconciler-and-its-packing-heuristic.md) reads the heuristic in `reconciler.go` against what you record here, and restores the flag at its own clean-up.

## Why this matters

EndpointSlice exists because one big `Endpoints` object makes every small change expensive: the whole object is rewritten and sent to every watcher. The arithmetic shows the cost, and a limit of five makes the controller's packing choices visible on a two-node cluster. Setting the flag once and keeping it until lab 15 saves a second restart and keeps these observations valid.

## Steps

### 1. Do the arithmetic first

From KEP-752, for a Service with **5,000 endpoints in a 1,000-node cluster**. Use ~100 bytes per endpoint, as the KEP's sample tables do (20,000 endpoints ≈ 2.0 MB):

1. One pod becomes not-ready. Under `v1.Endpoints`, how many bytes does the API server write to etcd, and how many does it push to watchers? There is one kube-proxy per node, and each holds a watch.
2. The same event under EndpointSlice, with the default limit of 100.
3. The ratio.

:white_check_mark: **Expect:** about 500 KB written and 500 MB pushed under `Endpoints`; about 10 KB and 10 MB under EndpointSlice; a ratio of 50, which is endpoints ÷ limit.

**Why:** those three numbers are the whole argument for the API existing.

### 2. Shrink the limit

On the control plane:

```sh
ssh zain@10.10.10.130
sudo cp /etc/kubernetes/manifests/kube-controller-manager.yaml /root/kcm.yaml.orig
sudo sed -i '/- kube-controller-manager/a\    - --max-endpoints-per-slice=5' /etc/kubernetes/manifests/kube-controller-manager.yaml
```

The static pod restarts itself, the mechanism from [P6](../../phases/06-kubelet-node.md#m6-5). Confirm the flag is live, not only written:

```sh
kubectl -n kube-system get pod -l component=kube-controller-manager \
  -o jsonpath='{.items[0].spec.containers[0].command}' | tr ',' '\n' | grep max-endpoints
```

:white_check_mark: **Expect:** `"--max-endpoints-per-slice=5"`, and the controller-manager pod `Running` again within a minute.

### 3. Create thirteen endpoints

```sh
kubectl create ns pack
kubectl -n pack create deployment idle --image=registry.k8s.io/pause:3.10 --replicas=13
kubectl -n pack expose deployment idle --port=80
watch() { kubectl -n pack get endpointslice -o json | jq -c '.items[]|{n:.metadata.name, rv:.metadata.resourceVersion, count:(.endpoints|length)}'; }
watch
```

:white_check_mark: **Expect:** three slices holding thirteen endpoints. Record each slice's name, count and `resourceVersion`.

### 4. Make four changes and record each

Record the slice count, each slice's endpoint count and each `resourceVersion` after every change:

```sh
kubectl -n pack scale deployment idle --replicas=14 ; sleep 3; watch     # change A: one added
kubectl -n pack delete pod $(kubectl -n pack get pod -o name | sed -n 3p) ; sleep 5; watch   # change B: one removed, one added
kubectl -n pack scale deployment idle --replicas=6  ; sleep 5; watch     # change C: eight removed at once
kubectl -n pack scale deployment idle --replicas=13 ; sleep 5; watch     # change D: seven added at once
```

:white_check_mark: **Expect:**

- **A** touches exactly **one** slice. The reconciler fills an existing slice that has room instead of creating one, and the other two `resourceVersion`s don't move.
- **B** leaves a slice *below* the limit instead of repacking everything to close the gap.
- **C** leaves **more slices than the endpoint count needs**.
- **D** fills those holes before creating anything new.

**Why:** the heuristic prefers a partly empty slice to a rewrite storm. That is step 1's cost model applied to the controller itself.

:warning: **If change D creates a fourth slice while a hole is open,** that is a finding. Write it down with the exact counts; it is not your mistake.

## Takeaway

> The controller would rather leave a slice half-empty than rewrite several, because every rewrite goes to every watcher.

## Write down

- [ ] The four changes, with a column for *slices whose `resourceVersion` moved*.
- [ ] The arithmetic from step 1.
- [ ] From these two alone, [the checklist's](../../phases/07-networking.md#checklist) claim: *why `Endpoints` didn't scale and slicing fixed it*.

## Clean up

```sh
kubectl delete ns pack --wait=true
```

**Leave `--max-endpoints-per-slice=5` in place.** [Lab 15](15-the-reconciler-and-its-packing-heuristic.md) needs it, and restores the original manifest from `/root/kcm.yaml.orig` at its own clean-up. **The topology stays.**

??? info "Resource notes"
    Fourteen `pause` pods at a few MiB each, all on the worker: under 50 MiB, and nothing that runs code. The flag change costs nothing; it is a control-plane restart, not an addition.
