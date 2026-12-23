<a id="the-diff-is-the-easy-half"></a>
# `manageReplicas`: the subtraction, and the two policies wrapped around it

!!! abstract "At a glance"
    **You will learn:** the desired-minus-actual arithmetic in `replica_set.go` is a few lines. Around it sit two policies you can predict before running anything: **creates go out in doubling batches, and deletes are ranked, not arbitrary.** You'll state both from source, predict which pods a scale-down kills, and check.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, and the Kubernetes clone in `~/src/kubernetes` on `forge`. This is [module 4.4's](../../phases/04-controllers.md#m4-4) `replica_set.go` reading question. [Your own `syncHandler`](15-the-hand-wired-loop.md) has the subtraction and neither policy.

## Why this matters

Your operator closes the gap between `spec.voices` and the ConfigMaps it finds. So does the ReplicaSet controller, but the subtraction is the easy half. The hard half is *how* it creates and *which* pods it deletes. Both choices are shaped by failure: a create storm against an API server that will refuse it, and a delete that must not need a network call to decide. [Lab 22](22-expectations-or-over-create.md) then adds the third mechanism around the same function.

## Steps

### 1. Read the three functions

```sh
cd ~/src/kubernetes
git grep -n 'func (rsc \*ReplicaSetController) manageReplicas' -A 40 -- pkg/controller/replicaset/replica_set.go
git grep -n 'slowStartBatch\|SlowStartInitialBatchSize\|BurstReplicas' -- pkg/controller/replicaset/replica_set.go pkg/controller/controller_utils.go
git grep -n 'getPodsToDelete\|ActivePodsWithRanks' -- pkg/controller/replicaset/ pkg/controller/controller_utils.go
git grep -n -A 70 'func (s ActivePodsWithRanks) Less' -- pkg/controller/controller_utils.go
```

Answer in writing:

- What is the batch sequence for a create of 20, and **why is it batched at all**? What failure does it protect against?
- List the tie-breaks in the delete ranking, in order, from the comparison function.

:white_check_mark: **Expect:**

- `slowStartBatch` starts at `SlowStartInitialBatchSize` (1) and doubles after each fully successful batch: **1, 2, 4, 8, then the remaining 5**. The first batch with any failure stops it, and the uncreated pods are left for the next sync. One sync never creates or deletes more than `BurstReplicas` (500).
- `ActivePodsWithRanks.Less` puts first, in order: unassigned before assigned; `Pending` before `Unknown` before `Running`; not ready before ready; lower `controller.kubernetes.io/pod-deletion-cost`; more pods from the same owner on the same node; ready more recently; more container restarts; created more recently.

**Why:** the comment above `slowStartBatch` says it. A namespace with a low quota would otherwise get 20 create requests, all refused, on every sync. With batching, a quota rejection or an admission webhook denial costs one wasted request, not `n`.

### 2. Measure the create side under a quota

A creation timestamp has one-second resolution, and 20 creates finish well inside a second. So you make the batches visible by making them fail. Cap the namespace at three pods, then ask for 20:

```sh
kubectl -n academy-lab create quota burst-cap --hard=pods=3
kubectl -n academy-lab apply -f - <<'EOF'
apiVersion: apps/v1
kind: ReplicaSet
metadata: {name: burst}
spec:
  replicas: 20
  selector: {matchLabels: {app: burst}}
  template:
    metadata: {labels: {app: burst}}
    spec:
      containers: [{name: pause, image: registry.k8s.io/pause:3.10}]
EOF
sleep 10
kubectl -n academy-lab get pods -l app=burst --no-headers | wc -l
kubectl -n academy-lab get events --field-selector involvedObject.name=burst,reason=FailedCreate
```

:white_check_mark: **Expect:** 3 pods, and `FailedCreate` warnings that say `exceeded quota`. Predict the first sync before you look: batches of 1 and 2 succeed, the batch of 4 fails, and the remaining 13 are never attempted. Each retry after that starts again at a batch of 1 and fails one create.

**Why:** a naive loop would have sent 17 doomed requests on every retry. Here the refusal costs a handful.

### 3. Lift the quota and watch the rest arrive

```sh
kubectl -n academy-lab delete quota burst-cap
kubectl -n academy-lab annotate rs burst poke="$(date +%s)" --overwrite
kubectl -n academy-lab get pods -l app=burst \
  -o custom-columns=NAME:.metadata.name,T:.metadata.creationTimestamp --sort-by=.metadata.creationTimestamp
```

:white_check_mark: **Expect:** 20 pods within a few seconds. The 17 new ones share one or two timestamps.

**Why:** the annotation is an update to the ReplicaSet, which enqueues its key at once. Without it, the key waits out its rate-limited backoff from the failed retries. The 17 creates went out as 1, 2, 4, 8, 2, but the timestamps are too coarse to show it. Step 2 is the proof; this is the recovery.

### 4. Predict, then measure the delete side

Make the pods differ in the ways the ranking cares about. Give the template a node selector no node matches, then scale up, so the five new pods stay `Pending` with no node. Then protect one running pod with a high deletion cost:

```sh
kubectl -n academy-lab patch rs burst --type=json \
  -p '[{"op":"add","path":"/spec/template/spec/nodeSelector","value":{"disktype":"nonexistent"}}]'
kubectl -n academy-lab scale rs burst --replicas=25
P=$(kubectl -n academy-lab get pods -l app=burst --field-selector=status.phase=Running -o name | head -1)
kubectl -n academy-lab annotate $P controller.kubernetes.io/pod-deletion-cost=1000
kubectl -n academy-lab get pods -l app=burst -o wide
```

Write down which 20 of the 25 you expect to die, then scale down and look:

```sh
kubectl -n academy-lab scale rs burst --replicas=5
sleep 5
kubectl -n academy-lab get pods -l app=burst -o wide
```

:white_check_mark: **Expect:**

- All five `Pending` pods die first.
- The annotated pod survives.
- Among the 19 other running pods, which four survive looks almost random.

**Why:** the running pods are equal on every rule until ready time and creation time. Those are compared on a log-2 scale (`LogarithmicScaleDown`, GA and locked on), so pods that came up within the same few seconds fall in one bucket and are ordered by UID. "Newer dies first" only holds when the ages really differ.

### 5. Turn it on your own operator

Your children are ConfigMaps. They can't be pending, unready or meaningfully newer.

:white_check_mark: **Expect:** one sentence in your notes saying **neither policy applies to your operator**, and why that's a defensible answer, not an omission.

**Why:** a controller whose children are pods needs both policies. One whose children are configuration needs neither. Deciding which kind you are is the design question this lab asks.

## Takeaway

> Every tie-break in the delete ranking is computable from objects already in the controller's cache. A ranking that needed a live query would put a network call inside a reconcile that must be cheap.

## Write down

- [ ] The batch sequence for 20, with its rationale.
- [ ] The ordered tie-break list.
- [ ] Your predicted versus actual victims.
- [ ] The one-sentence verdict on your own operator.

??? question "Check yourself"
    A ReplicaSet in a namespace with a 3-pod quota is asked for 20 replicas. How many create requests does its first sync send?

    ??? success "Answer"
        Seven: one, then two, then a batch of four that all fail. The failed batch stops it, so the last 13 are never sent.

## Clean up

Delete the ReplicaSet before moving on. [Lab 22](22-expectations-or-over-create.md) counts objects, and a stray ReplicaSet makes the count ambiguous.

```sh
kubectl -n academy-lab delete rs burst
kubectl -n academy-lab delete quota burst-cap --ignore-not-found
```

The topology stays up.

??? info "Resource notes"
    25 `pause` pods on the `pair` worker, at a few MB each. They exist for minutes, and several are deliberately `Pending`, which costs nothing.
