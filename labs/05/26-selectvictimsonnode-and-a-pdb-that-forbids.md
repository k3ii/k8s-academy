<a id="selectvictimsonnode-and-a-pdb-that-forbids"></a>
# A PodDisruptionBudget that steers preemption but cannot stop it

!!! abstract "At a glance"
    **You will learn:** `SelectVictimsOnNode` takes `PodDisruptionBudget`s into account while choosing victims, but only as a preference. Given a choice, the scheduler preempts a pod the budget doesn't cover. Given no choice, it preempts a covered pod anyway, with zero disruptions allowed. The budget is enforced by the Eviction API, and preemption doesn't use it.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, still filled with `academy-low` `ballast` pods. You need [the nomination mechanism](25-priority-and-the-nominated-node.md), where preemption succeeded with no budget in place.

## Why this matters

A team that puts a `maxUnavailable: 0` budget on a workload often believes the scheduler will never touch it. That belief holds for `kubectl drain`, which uses the Eviction API, and fails for preemption. This lab shows both halves: the budget steering, and the budget overridden.

## Steps

### 1. Read before you run

Both files, in the order [the area gives them](../../strands/source-reading.md#area-3-scheduler):

```sh
grep -n 'func .*SelectVictimsOnNode\|func filterPodsWithPDBViolation\|numViolatingVictim' pkg/scheduler/framework/plugins/defaultpreemption/default_preemption.go
sed -n '/func .*SelectVictimsOnNode/,/^}/p' pkg/scheduler/framework/plugins/defaultpreemption/default_preemption.go
grep -n 'pdb\|PodDisruptionBudget\|DisruptionsAllowed' pkg/scheduler/framework/preemption/preemption.go | head
```

Answer three questions in writing. In what order are candidate pods considered for eviction? What makes a set of victims *sufficient*? And, the module's question: **where** is the budget accounted for?

:white_check_mark: **Expect:**

- All lower-priority pods on the node are removed at once, and the preemptor must fit with them gone.
- The removed pods are sorted by importance and split by `filterPodsWithPDBViolation` into those a budget covers and those it doesn't.
- The budget is accounted for when choosing *which* victims to keep, not *whether* to preempt. Covered pods are given back first; any that can't be are still victims, counted in `numViolatingVictim`. Across nodes, `pickOneNodeForPreemption` then prefers the node with the fewest violations.

### 2. Name the two-pass structure

The algorithm removes a set of pods, checks the fit, and then tries to put some back. Say what putting them back is for, in one sentence.

:white_check_mark: **Expect:** it keeps the victim set minimal. That's the difference between a correct preemption and a wasteful one.

### 3. Free one slot and fill it with an uncovered pod

Record the `ballast` size, scale it down by one, and put an unlabelled low-priority pod in the space:

```sh
N=$(kubectl -n sched-lab get deployment ballast -o jsonpath='{.spec.replicas}'); echo $N
kubectl -n sched-lab scale deployment ballast --replicas=$((N-1))
kubectl -n sched-lab run spare --image=registry.k8s.io/pause:3.9 --restart=Never \
  --overrides='{"spec":{"priorityClassName":"academy-low","containers":[{"name":"pause","image":"registry.k8s.io/pause:3.9","resources":{"requests":{"cpu":"500m"}}}]}}'
kubectl -n sched-lab get pods -o wide
```

:white_check_mark: **Expect:** `N-1` `ballast` pods and `spare`, all `Running` on the worker.

### 4. Cover the ballast pods with a budget that allows nothing

```sh
kubectl -n sched-lab apply -f - <<'EOF'
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata: {name: no-disruption}
spec:
  maxUnavailable: 0
  selector: {matchLabels: {app: ballast}}
EOF
kubectl -n sched-lab get pdb no-disruption
```

:white_check_mark: **Expect:** `ALLOWED DISRUPTIONS` is `0`.

:warning: **If it isn't 0**, the budget doesn't match what you think it matches. Fix that before continuing, or you'll misread everything after it.

### 5. Submit a preemptor that has a choice

```sh
kubectl -n sched-lab run bully --image=registry.k8s.io/pause:3.9 --restart=Never \
  --overrides='{"spec":{"priorityClassName":"academy-high","containers":[{"name":"pause","image":"registry.k8s.io/pause:3.9","resources":{"requests":{"cpu":"500m"}}}]}}'
kubectl -n sched-lab get events --field-selector reason=Preempted
kubectl -n sched-lab get pods -o wide
```

:white_check_mark: **Expect:** `spare` preempted, `bully` running in its place, and every `ballast` pod untouched, with unchanged ages.

**Why:** removing `spare` alone frees enough. The covered `ballast` pods were all given back first, so none is a victim. The budget steered the choice.

### 6. Take away the choice

Remove `bully`, put `ballast` back to full size, and submit the same preemptor:

```sh
kubectl -n sched-lab delete pod bully
kubectl -n sched-lab scale deployment ballast --replicas=$N
kubectl -n sched-lab get pdb no-disruption
kubectl -n sched-lab run bully --image=registry.k8s.io/pause:3.9 --restart=Never \
  --overrides='{"spec":{"priorityClassName":"academy-high","containers":[{"name":"pause","image":"registry.k8s.io/pause:3.9","resources":{"requests":{"cpu":"500m"}}}]}}'
kubectl -n sched-lab get events --field-selector reason=Preempted
kubectl -n sched-lab get pods -o wide
```

:white_check_mark: **Expect:** `ALLOWED DISRUPTIONS` still `0`, and yet a `ballast` pod is preempted and `bully` runs. The Deployment creates a replacement `ballast` pod, which stays `Pending`.

**Why:** the only lower-priority pods on the worker are covered, so the scheduler breaks the budget rather than give up. It deletes the victim with a plain `DELETE`, after marking it with a `DisruptionTarget` condition, not through the Eviction API. That's why the budget has no say.

### 7. Guarantee or preference?

Answer from the source, not the documentation: is a `PodDisruptionBudget` a **guarantee** here, or a preference? Then say separately what the *Eviction API* does with the same budget.

:white_check_mark: **Expect:** a preference to the scheduler; it minimises violations, and nothing more. The Eviction API refuses an eviction that would break the budget. They are two different enforcement points, and only the scheduler's is in this phase.

??? question "Check yourself"
    If a budget can't make preemption fail, what does? And what does `FailedScheduling` say when it does?

    ??? success "Answer"
        No candidate node: no lower-priority pods whose removal makes room, or a preemptor with `preemptionPolicy: Never`. The event then ends with a tail like `preemption: 0/2 nodes are available: 1 No preemption victims found for incoming pod, 1 Preemption is not helpful for scheduling.` That message is the one most often misread as a capacity problem: the cluster is full, preemption is on, priority is high, and nothing happens.

## Takeaway

> A budget steers preemption toward pods it doesn't cover. It cannot stop it. Only the Eviction API enforces a budget, and preemption doesn't go through it.

## Write down

- [ ] The three answers from step 1, with `file:line`. [The capstone](37-the-capstone-narrative.md) asks you to narrate from the `SelectVictimsOnNode` citation.
- [ ] The sentence from step 2.
- [ ] Which pod was preempted in step 5 and in step 6, and `ALLOWED DISRUPTIONS` at each.
- [ ] Your answer to step 7.

## Clean up

```sh
kubectl -n sched-lab delete pdb no-disruption
kubectl -n sched-lab delete pod bully --ignore-not-found
kubectl -n sched-lab delete pod spare --ignore-not-found
```

`spare` is normally already gone, preempted in step 5. Keep `ballast` and the PriorityClasses. **The topology stays.**

??? info "Resource notes"
    One PDB, one extra pod and two preemptions on an already-full `pair`. Nothing new stays running. 7.5GB total.
