<a id="4c3-two-replicas-no-leader-election"></a>
# 4.C3 — two replicas, no lease, and the fight you can measure

!!! abstract "At a glance"
    **You will learn:** with `--leader-elect=false` and two replicas, the operator doesn't visibly break, and that's the drill. The damage is a measurable fight: a doubled write rate, a conflict count, and a status field that flaps between two values. You have to go and look for each one, because the Ensembles keep converging the whole time. Turning the lease back on ends all three at once.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the working leader election from lab 28](28-two-replicas-one-lease.md), which this removes, and [the two-leader window from lab 29](29-why-the-renew-deadline-is-shorter.md), which showed that converging isn't the same as being correct.

## Why this matters

This is [chaos drill 4.C3](../../phases/04-controllers.md#chaos), module 4.5's payoff. Most people expect two uncoordinated controllers to create duplicates or throw errors. They don't, and that's what makes the fight dangerous: it's quiet. Counting the symptoms under three configurations shows what the lease actually buys. It's also why `kube-controller-manager` and `kube-scheduler` ship with `--leader-elect=true`.

## Setup

### 1. Keep the escape hatch ready

Have this in a second terminal before you start:

```sh
kubectl -n academy-build scale deploy academy-operator --replicas=1
```

Everything below is reversed by that, plus setting the flag back to `true`.

:white_check_mark: **Expect:** the command typed and ready, not yet run.

### 2. Add a `--leader-elect` flag

Give the operator a `--leader-elect` flag, defaulting to `true`. Name it after [`kube-controller-manager`'s](../../phases/04-controllers.md#m4-5), because it's the same switch. With `false`, call `Run` directly instead of through `RunOrDie`. Rebuild and roll out the image.

:white_check_mark: **Expect:** the Deployment rolls out, and behaviour is unchanged: one leader, one standby.

### 3. Seed ten Ensembles

Ten objects with `voices: 3` give two loops enough work to collide over:

```sh
for i in $(seq 1 10); do
  kubectl apply -f - <<YAML
apiVersion: academy.k3ii.dev/v1alpha1
kind: Ensemble
metadata: {name: fight-$i, namespace: default}
spec: {voices: 3, registryNamespace: academy-registry}
YAML
done
```

:white_check_mark: **Expect:** ten `ensemble.academy.k3ii.dev/fight-N created` lines, then thirty `fight-*-voice-*` ConfigMaps in `default`, and ten new keys in `ensemble-registry` in `academy-registry`.

## Steps

### 1. Predict, in writing

Two identical controllers, both reconciling all ten objects. Which do you expect: duplicate ConfigMaps, a status that flaps, errors in the logs, or nothing visible at all? Commit to an answer. The drill's value is in being wrong about it.

:white_check_mark: **Expect:** one written prediction, before you change anything.

### 2. Turn the lease off and let both run

There's no `kubectl set args`, so patch the container's `args`. This replaces the whole list, so include any other flags your Deployment passes:

```sh
kubectl -n academy-build patch deploy academy-operator --type=json \
  -p '[{"op":"add","path":"/spec/template/spec/containers/0/args","value":["--leader-elect=false"]}]'
kubectl -n academy-build scale deploy academy-operator --replicas=2
kubectl -n academy-build rollout status deploy/academy-operator
kubectl -n academy-build logs -l app=academy-operator --prefix -f | tee /tmp/fight.log
```

:white_check_mark: **Expect:** both pods log reconciles. Neither logs an attempt to acquire a lease.

### 3. Make one copy slow

The two copies need to hold different views of the same object. A Deployment gives both pods the same args, so run the slow copy on `forge` instead. Drop the Deployment to one replica, and start a second copy with [the `--slow-reconcile` flag from 4.C1](17-4c1-kill-it-mid-reconcile.md):

```sh
kubectl -n academy-build scale deploy academy-operator --replicas=1
cd ~/k8s-academy/build/04-operator-clientgo
go run ./cmd/operator --kubeconfig=$HOME/.kube/config --leader-elect=false --slow-reconcile=3s -v=2 2>&1 | tee /tmp/fight-slow.log
```

:white_check_mark: **Expect:** still two writers with no lease: one fast in the cluster, one slow on `forge`.

### 4. Change something, and watch the status, not the children

```sh
kubectl patch ensemble fight-1 --type=merge -p '{"spec":{"voices":6}}'
kubectl get ensemble fight-1 -o jsonpath='{.status}{"\n"}' ; sleep 1 ; kubectl get ensemble fight-1 -o jsonpath='{.status}{"\n"}'
kubectl get ensemble fight-1 -w -o custom-columns=GEN:.metadata.generation,OBS:.status.observedGeneration,READY:.status.readyVoices,RV:.metadata.resourceVersion
```

:white_check_mark: **Expect:** six ConfigMaps for `fight-1`, no duplicates. But `READY` flaps between values for seconds at a time, and `RV` climbs faster than one writer would move it.

**Why:** the slow copy writes a `readyVoices` computed from a view that was already stale when it started. Each write succeeds, because each writer re-read first. The field just holds the wrong number, and anything that reads it to make a decision reads the wrong number too.

### 5. Count the fight instead of describing it

`STAGE/write` is the tag from [lab 4](04-five-log-lines-five-stages.md). If your operator logs its writes with a different line, grep for that.

```sh
grep -c 'STAGE/write' /tmp/fight.log /tmp/fight-slow.log
grep -ci 'conflict\|the object has been modified' /tmp/fight.log /tmp/fight-slow.log
kubectl get events --field-selector involvedObject.name=fight-1 --sort-by=.lastTimestamp | tail
```

Then stop the `forge` copy, run the same patch with one replica only, and count again.

:white_check_mark: **Expect:**

- **Roughly double the writes** for the same work with two copies. Each write is a `resourceVersion` bump that every watcher in the cluster has to process.
- **A conflict count above zero** with two copies, and zero with one. Each conflict costs a round trip and a retry, so the objects still converge and the logs look busy, not broken.
- **Duplicate Events** on `fight-1` with two copies. That's the cheapest symptom to spot in a real cluster, and the one people notice first.

**Why:** two replicas of a controller aren't two workers sharing a queue. They're two workers each doing the whole queue.

### 6. End it

Set the flag back, leave both replicas up, and repeat step 5:

```sh
kubectl -n academy-build patch deploy academy-operator --type=json \
  -p '[{"op":"add","path":"/spec/template/spec/containers/0/args","value":["--leader-elect=true"]}]'
kubectl -n academy-build scale deploy academy-operator --replicas=2
```

:white_check_mark: **Expect:** the three numbers match the single-replica run.

**Why:** the lease bought no correctness the API server wasn't already providing. What it bought is a great deal of *quiet*.

## Takeaway

> Without a lease, two replicas don't break; they fight. The cost is doubled writes, conflicts and a status that lies, and none of it shows up unless you count.

This is why `kube-controller-manager` and `kube-scheduler` ship with `--leader-elect=true`, and nobody runs them any other way. [3.C4](../../phases/03-api-machinery.md#chaos) showed you the other side, when those leases went unrenewed during the outage.

## Write down

- [ ] Your step 1 prediction, word for word.
- [ ] The nine numbers from steps 5 and 6: writes, conflicts and duplicate Events under each of the three configurations (two copies with no lease, one copy, two replicas with the lease).
- [ ] The flapping status values, with their timestamps.
- [ ] One sentence on which of the four symptoms you'd actually detect in production, and how.

## Clean up

Leave `--leader-elect=true`, scale back to one replica, and delete the ten Ensembles:

```sh
kubectl -n academy-build scale deploy academy-operator --replicas=1
kubectl delete ensemble $(printf 'fight-%d ' $(seq 1 10))
kubectl -n academy-registry get configmap ensemble-registry -o jsonpath='{.data}' ; echo
```

Confirm `ensemble-registry` has no `fight-*` keys left. A fight during deletion is the one way this drill can leave litter. Make sure the `forge` copy is stopped. **The topology stays.** [The second operator](31-scaffold-the-same-operator.md) is built against this same cluster.

??? info "Resource notes"
    Unchanged from [lab 28](28-two-replicas-one-lease.md). Two replicas is the steady state for all of module 4.5. The slow copy in step 3 runs on `forge`, not on `pair`.
