<a id="the-capstone-writeup"></a>
# The capstone: two operators, one proof, four citations

!!! abstract "At a glance"
    **You will build:** [the capstone](../../phases/04-controllers.md#capstone) as the phase specifies it. That's the hand-wired operator managing a CRD end to end, **shown** surviving a mid-reconcile kill with no lost work, plus [the written diff](33-the-diff.md), plus four `file:line` citations a hostile reader could check. Each citation is verified live, not copied.

    **Before you start:** everything in this phase. Nothing new is built here; this is assembly, and it should take an afternoon. It runs on [`pair`](../../strands/lab-topologies.md#pair) for the last time. The kill is [4.C1](17-4c1-kill-it-mid-reconcile.md), done against the in-cluster operator.

## Why this matters

The phase's claim is that a level-triggered reconcile loses no work when it's killed, because it re-reads the world instead of trusting the event. A claim like that is only worth something as evidence: a transcript that shows work interrupted and then completed, and citations that survive a reader checking them. This lab turns the phase's artifacts into that evidence, then takes [the gate](../../phases/04-controllers.md#gate). [P5's](../../phases/05-scheduler.md) scheduler is this same loop with a harder `syncHandler`.

## Steps

### 1. Restore artifact 1 as the running operator

The capstone is artifact 1's; artifact 2 is evidence about it. Scale artifact 2 to zero, then bring artifact 1 back to one replica with `--leader-elect=true`. Give it `--slow-reconcile=3s` too, so the kill window is wide enough to hit. The `args` patch replaces the whole list, so include any other flags your Deployment passes:

```sh
kubectl -n 04-operator-kubebuilder-system scale deploy 04-operator-kubebuilder-controller-manager --replicas=0
kubectl -n academy-build patch deploy academy-operator --type=json \
  -p '[{"op":"add","path":"/spec/template/spec/containers/0/args","value":["--leader-elect=true","--slow-reconcile=3s"]}]'
kubectl -n academy-build scale deploy academy-operator --replicas=1
kubectl -n academy-build rollout status deploy/academy-operator
```

Create the object the proof runs against:

```sh
kubectl apply -f - <<'YAML'
apiVersion: academy.k3ii.dev/v1alpha1
kind: Ensemble
metadata: {name: capstone, namespace: default}
spec: {voices: 3, registryNamespace: academy-registry}
YAML
```

:white_check_mark: **Expect:** one `academy-operator` pod, no artifact 2 pods, and three `capstone-voice-N` ConfigMaps in `default`.

### 2. Record the no-lost-work proof as a transcript

A transcript, not a claim. First find the operator's process on the worker, the same way as [lab 28](28-two-replicas-one-lease.md):

```sh
POD=$(kubectl -n academy-build get pod -l app=academy-operator -o jsonpath='{.items[0].metadata.name}')
CID=$(ssh zain@10.10.10.131 "sudo crictl ps -q --pod \$(sudo crictl pods -q --name $POD)")
PID=$(ssh zain@10.10.10.131 "sudo crictl inspect -o go-template --template '{{.info.pid}}' $CID")
```

Then run this in one terminal, as one continuous session, in this order:

```sh
date +%T.%3N
kubectl get ensemble capstone -o jsonpath='{.spec.voices} {.status.readyVoices}{"\n"}'
kubectl get cm -l academy.k3ii.dev/ensemble=capstone --no-headers | wc -l
kubectl patch ensemble capstone --type=merge -p '{"spec":{"voices":8}}'
sleep 4 && ssh zain@10.10.10.131 "sudo kill -KILL $PID"   # SIGKILL mid-reconcile, per 4.C1
kubectl get cm -l academy.k3ii.dev/ensemble=capstone --no-headers | wc -l   # mid-flight: fewer than 8
sleep 60     # the kubelet restarts the container; nobody touches anything
kubectl get cm -l academy.k3ii.dev/ensemble=capstone --no-headers | wc -l   # after: 8
kubectl get ensemble capstone -o jsonpath='{.status}{"\n"}'
date +%T.%3N
```

:white_check_mark: **Expect:** the mid-flight count is neither 3 nor 8. Afterwards it's 8, and `status.readyVoices` is 8, with no manual step between them.

**Why:** the mid-flight count is the line that carries the proof. Without it, the transcript only proves the operator can make eight ConfigMaps, which nobody doubted. With it, the transcript proves work was interrupted and completed anyway. That's the entire capstone. `SIGKILL` matters here: a pod delete sends `SIGTERM` first, which gives the process a chance to tidy up.

:warning: **If the mid-flight count is always 8**, the reconcile is too fast to catch. Raise `--slow-reconcile` rather than settle for a weaker proof.

### 3. Verify the four citations live

Use [P2's archaeology standard](../../strands/source-archaeology.md#drills). For each citation, open the file at the recorded line, confirm the code is what you claimed, and record the commit sha beside it.

- The **key-enqueue-not-object** line in your controller, against [its `sample-controller` model](02-the-line-that-enqueues-a-key.md).
- The **requeue-on-error** line that makes the restart lossless. Step 2's transcript is evidence for this one.
- The **`ErrResourceExpired`/410 handling** in `tools/cache/reflector.go` that your informer relies on, from [lab 10](10-the-410-under-your-own-informer.md).
- The **`Expectations` types** in `controller_utils.go`, if your operator needed them. If it didn't, write one sentence on [why deterministic names made them unnecessary](22-expectations-or-over-create.md). That's a better answer than a citation.

`tools/cache` holds two 55 KB files. A line number copied three weeks ago has probably rotted, so re-derive each one with `git grep -n` and record the sha.

:white_check_mark: **Expect:** four citations, each with a sha. At least one will have moved. That's the expected outcome, and it's why this step exists.

### 4. Assemble the write-up

Build it from the six module artifacts you already have:

- [the corrected diagram](13-the-same-drawing-corrected.md)
- the 410 chain
- the five hand-wired parts
- [the `Terminating` diagnosis](26-a-namespace-stuck-in-terminating.md)
- [the failover timing](28-two-replicas-one-lease.md)
- [the diff](33-the-diff.md)

Add the three falsifiable claims. Each artifact was written while it was fresh. The job here is to check they still agree with each other, not to rewrite them.

:white_check_mark: **Expect:** one document holding the six artifacts and the three claims, with no contradictions between them.

### 5. Take the gate honestly

[Its three conditions](../../phases/04-controllers.md#gate) are answerable yes or no. Condition 3 asks whether the 410-to-relist chain is second nature across etcd, the watch cache and your reflector. You've now met it three times. Say it out loud without looking.

:white_check_mark: **Expect:** a yes to all three. If you can't say the chain, the fix is [lab 10](10-the-410-under-your-own-informer.md) again, not more reading.

## Takeaway

> Work interrupted and completed anyway, shown in one transcript, is the proof that the reconcile trusts the world and not the event.

## Write down

- [ ] The transcript.
- [ ] The four citations, with shas.
- [ ] The assembled write-up.
- [ ] One paragraph you'll actually want in [P5](../../phases/05-scheduler.md): what will the scheduler have that your operator didn't, given that it's this same loop with a harder `syncHandler`?

## Clean up

The phase ends here. Push both build trees and the write-up first, because the cluster goes and the code doesn't live on it:

```sh
cd ~/k8s-academy && git add build/04-operator-clientgo build/04-operator-kubebuilder && git commit && git push
just tofu labs destroy
```

**The topology goes.** [P5](../../phases/05-scheduler.md) opens with several days of reading before it needs a cluster at all, so leaving `pair` up would be 5.0GB spent on nothing. Re-provisioning is [one command](../../strands/lab-topologies.md#provision) and takes minutes. The probes in `~/probes/` are on `forge`, which stays.

??? info "Resource notes"
    Nothing new. It's the same cluster running one operator.
