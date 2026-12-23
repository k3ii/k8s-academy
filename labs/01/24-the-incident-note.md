<a id="the-incident-note"></a>
# The one-page incident note

!!! abstract "At a glance"
    **You will build:** one page that describes the wedged rollout, written so another person can reproduce your diagnosis without asking you a question. This is [the capstone's second half](../../phases/01-operate-shallow.md#capstone) and [a gate condition](../../phases/01-operate-shallow.md#gate).

    **Before you start:** you need [the 1.C3 transcript](22-botch-a-rollout-and-roll-back.md). Write from the transcript, not from memory; the difference shows on the page. The writing is desk work, but this lab ends the phase's cluster, so do it while [`pair`](../../strands/lab-topologies.md#pair) is still up and you can go back to check a claim.

## Why this matters

A diagnosis nobody else can follow is only half done. This note is the format that [P6](../../phases/06-kubelet-node.md), [P8](../../phases/08-storage.md) and [P11](../../phases/11-synthesis.md) build on, each with a harder incident. Here you practise it on a failure you caused and measured yourself.

## Steps

Write four sections, in this order. The order is the point.

### 1. Symptom

Say what a person would have noticed from outside, before any diagnosis. Include what was *not* wrong: the service stayed up, and no request failed.

:white_check_mark: **Expect:** the word *ReplicaSet* doesn't appear. If it does, you've written a conclusion, not a symptom.

### 2. The objects you inspected, in order

Write four or five lines. Each line is one command and the one fact it contributed. Keep the steps that contributed nothing.

:white_check_mark: **Expect:** a reader can follow this section on their own cluster and see what you saw.

**Why:** a diagnosis is a search, and the dead ends are the honest part.

### 3. The mechanism

Answer four questions:

- Why did the rollout stop instead of rolling back, even after its progress deadline?
- Why did the old ReplicaSet still exist to roll back to?
- Which field capped the blast radius?
- How many replicas served at `maxUnavailable: 2`, and how many requests failed? You measured both, so use the measurements.

Also name the controller, and the two values it compared.

:white_check_mark: **Expect:** your answer to the second question gets the causality the right way round. The old ReplicaSet was not kept *for* the rollback. It was kept because [`revisionHistoryLimit`](08-rolling-update-predictions.md) hadn't trimmed it yet, and rollback is possible as a consequence.

**Why:** this sentence defeats most people on the first attempt. Getting it right is the difference between a note that explains and a note that narrates.

### 4. The fix, and the risk of the fix

Say what `rollout undo` actually did, and to which object. Then say what it did *not* do.

:white_check_mark: **Expect:** you point out that the broken image is still the image in your registry, in your chart, and in the next `helm upgrade`.

## Constraints

- **One page.** If it runs long, the mechanism section is doing work that belongs in section 2.
- **No `file:line` citations.** [The phase stays deliberately above the source](../../phases/01-operate-shallow.md#capstone). The trace runs through objects and controllers. That standard returns in [P2](../../phases/02-etcd.md).
- **Reproducible.** A reader can follow section 2 on their own cluster. Include the manifest that broke it.

## Takeaway

> The old ReplicaSet wasn't kept for the rollback. It was kept because nothing had trimmed it yet, and the rollback is a consequence.

## Write down

- [ ] The note itself, committed. It is the artifact.

## Clean up

**The topology goes.** Before you destroy it, check two things:

- [The kubeadm map](02-what-kubeadm-generated.md) is written and committed. P3 reads the map, not the guest.
- The chart is committed. [The checklist](../../phases/01-operate-shallow.md#checklist) asks for the chart, not a running release.

Then uninstall, and prove [lab 23's last gate condition](23-the-multi-service-app.md):

```sh
helm uninstall app
kubectl get all,ingress -l app.kubernetes.io/instance=app
kubectl get pvc
```

:white_check_mark: **Expect:** `No resources found` from both. `helm uninstall` does not delete a PVC made by a StatefulSet's `volumeClaimTemplates`. If `get pvc` lists one, delete it by hand.

Then [destroy the topology](../../strands/lab-topologies.md#teardown):

```sh
just tofu labs destroy
```

The rest of the phase doesn't use this cluster. [The Go primer](25-the-go-primer-program.md) needs no cluster, and [the CKAD block](26-ckad-drill-block.md) wants a fresh one.
