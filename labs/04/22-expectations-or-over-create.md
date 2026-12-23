<a id="expectations-or-over-create"></a>
# Make your own operator over-create, then name the two defences against it

!!! abstract "At a glance"
    **You will learn:** a diff-driven reconcile that counts children in a cache it has just written to will create them twice, and you can make it happen on demand. **There are exactly two defences, and your operator already uses one by accident:** deterministic child names, or `ControllerExpectations`. You'll say which fits which kind of controller, and why ReplicaSet can't use the first.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with the operator running as `go run` on [`forge`](../../strands/lab-topologies.md#build-guest). You need [the read-your-own-write gap](12-4c4-act-before-the-cache-is-synced.md), which showed the cache doesn't contain your write yet. This is [objective 5](../../phases/04-controllers.md#objectives) and [module 4.4's](../../phases/04-controllers.md#m4-4) `Expectations` reading question.

## Why this matters

Your reconcile creates a child, then the next reconcile counts children in the informer cache. If the watch event for the first create hasn't arrived yet, the count is short and you create again. Under load this isn't rare: a second event arriving during the first reconcile is the normal case. This lab makes the bug, shows why your operator survives it, and reads the mechanism ReplicaSet needs because it can't.

## Steps

### 1. Add `--double-enqueue`

After a successful reconcile, re-add the key immediately, not only on error.

:white_check_mark: **Expect:** with the flag set, every reconcile of a key is followed at once by a second one.

**Why:** this isn't a contrivance. **It is exactly what a second event arriving during the first reconcile does.**

### 2. Count children under both naming schemes

Run with the flag, on an `Ensemble` with `voices: 4`:

```sh
kubectl -n academy-lab apply -f - <<'EOF'
apiVersion: academy.k3ii.dev/v1alpha1
kind: Ensemble
metadata: {name: beta}
spec: {voices: 4, registryNamespace: academy-registry}
EOF
kubectl -n academy-lab get configmaps | grep beta-voice | wc -l
```

Then change one thing: create children with `GenerateName: "beta-voice-"` instead of `Name: fmt.Sprintf("beta-voice-%d", i)`. Delete `beta`, and run it again.

:white_check_mark: **Expect:**

- Deterministic names: **4** ConfigMaps, and a stream of `AlreadyExists` errors in the log. Noise, not damage.
- `GenerateName`: **8, or 12**, and nothing ever cleans them up while `beta` exists.

**Why:** with generated names, the next reconcile counts twelve and wants four. If your reconcile deletes surplus children, it now oscillates. If it doesn't, the surplus is permanent.

:warning: **If you get exactly four with `GenerateName`,** the cache caught up before the second reconcile counted. It's a race; run it again.

### 3. Read what the tree does instead

Find the three places the mechanism has to appear:

```sh
cd ~/src/kubernetes
git grep -n 'type ControllerExpectations\|func (r \*ControllerExpectations) SatisfiedExpectations\|ExpectCreations\|CreationObserved\|ExpectationsTimeout' \
  -- pkg/controller/controller_utils.go
git grep -n 'expectations\.' -- pkg/controller/replicaset/replica_set.go
```

Answer: **where is the expectation set, where is it satisfied, and what happens on the reconcile that finds it unsatisfied?**

:white_check_mark: **Expect:**

- **Set:** `ExpectCreations` in `manageReplicas`, just before the creates.
- **Satisfied:** `CreationObserved` in `addPod`, when the informer delivers each new pod.
- **Checked:** `SatisfiedExpectations` near the top of `syncReplicaSet`. While it's unsatisfied, the sync skips `manageReplicas` entirely. It still writes status, it doesn't block, and it doesn't retry immediately.

**Why:** the sync waits for its own writes to come back through the watch, and each `addPod` enqueues the ReplicaSet again. The 5-minute `ExpectationsTimeout` stops a lost event from wedging the controller forever. That timeout admits the cache may never deliver, and it's what stops the mechanism from being a distributed lock.

### 4. Put the same pressure on a ReplicaSet

Scale one to 10 and delete its pods repeatedly while it works:

```sh
kubectl -n academy-lab create deployment steady --image=registry.k8s.io/pause:3.10 --replicas=10
for i in 1 2 3 4 5; do kubectl -n academy-lab delete pod -l app=steady --wait=false; sleep 1; done
kubectl -n academy-lab get pods -l app=steady --no-headers | grep -vc Terminating
```

:white_check_mark: **Expect:** never more than 10 pods that aren't `Terminating`, and exactly 10 once it settles.

**Why:** pods with a `deletionTimestamp` don't count as active, so the total can briefly pass 10. That isn't over-creation. The active count never does.

## Takeaway

> Your operator's immunity comes from its API, not from care taken in its reconcile. Four voices are four *named* children; four replicas are four *interchangeable* ones, and interchangeable things can't be counted by name.

| | Deterministic names | `ControllerExpectations` |
|---|---|---|
| makes creates | idempotent | counted |
| costs | you must be able to name every child | a counter, a timeout, and three call sites to keep correct |
| fails when | two children are genuinely identical and both needed | the informer misses an event and the timeout is what saves you |
| available to ReplicaSet | **no**: pod names are generated, so two identical pods can coexist | yes, and this is why it exists |

## Write down

- [ ] The counts under both naming schemes.
- [ ] The three `Expectations` call sites, with `file:line`.
- [ ] The table above, with your operator's row filled in, and one sentence on which kind of controller yours is.

This is [the checklist's](../../phases/04-controllers.md#checklist) claim about over-creation, and one of [the capstone's](../../phases/04-controllers.md#capstone) four citations.

??? question "Check yourself"
    A ReplicaSet's sync finds its expectations unsatisfied. Does it requeue itself?

    ??? success "Answer"
        No. It skips `manageReplicas`, updates status and returns. It's woken again by the pod events it's waiting for, or, if those never come, the expectations expire after five minutes and a later sync acts.

## Clean up

```sh
kubectl -n academy-lab delete ensemble beta
kubectl -n academy-lab delete configmap -l academy.k3ii.dev/ensemble=beta --ignore-not-found
kubectl -n academy-lab delete deployment steady
```

The second line is the one that matters. The extras from the `GenerateName` run have owner references and *should* go with the parent. Check that they did. If any survived, you've found a second bug worth a line in the journal.

Restore deterministic naming before continuing. The topology stays up.

??? info "Resource notes"
    A dozen ConfigMaps and ten `pause` pods, briefly.
