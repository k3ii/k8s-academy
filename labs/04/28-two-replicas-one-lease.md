<a id="two-replicas-one-lease"></a>
# Two replicas, one Lease, and a failover you can time

!!! abstract "At a glance"
    **You will build:** [objective 7's](../../phases/04-controllers.md#objectives) measurement. The operator runs two replicas with `LeaseLock` leader election. You watch a `Lease` object change hands and time two failovers, a hard kill and a graceful one, against the three durations you configured.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [the in-cluster deployment from lab 19](19-stage-2-and-the-role-you-write-yourself.md), where two replicas is a one-word change. Both replicas run in `academy-build` on the worker node (`10.10.10.131`). This lab answers [module 4.5's](../../phases/04-controllers.md#m4-5) `leaderelection.go` reading question.

    **Keep it running:** both replicas stay up for [lab 29](29-why-the-renew-deadline-is-shorter.md).

## Why this matters

Two replicas of a controller with nothing coordinating them is two writers doing the same job ([4.C3](30-4c3-two-replicas-no-leader-election.md) measures that). Leader election makes one of them act and the other wait. The cost is a failover gap, and that gap depends on how the leader died. Measuring both cases is how you learn what the three durations actually do, before [lab 29](29-why-the-renew-deadline-is-shorter.md) asks why they're ordered the way they are.

## Build

Wrap the controller's `Run` in `leaderelection.RunOrDie`:

- **The lock:** a `resourcelock.LeaseLock` in `academy-build`, named `academy-operator`.
- **The identity:** the pod name from the downward API, plus a per-process UUID suffix. `kube-controller-manager` and `controller-runtime` both use `<hostname>_<uuid>`. The suffix makes a container restarted inside the same pod a new candidate, rather than a process that silently resumes its predecessor's lease.
- **The durations:** `client-go` has no defaults for them; a zero value fails validation. Set the values core components use: `LeaseDuration: 15s`, `RenewDeadline: 10s`, `RetryPeriod: 2s`.

The callbacks impose three rules:

- **`OnStartedLeading` receives a context.** Every worker must stop when it's cancelled. A goroutine that ignores it keeps reconciling after it lost the lease. That's the two-leader state this mechanism exists to prevent.
- **`OnStoppedLeading` must not try to clean up gracefully.** By the time it runs, another process may already be leading. The right body is a log line and an exit.
- **`ReleaseOnCancel: true`**, so a clean shutdown hands the lease back instead of making the standby wait out the full duration. Cancel the context you pass to `RunOrDie` on `SIGTERM`, or this field never fires. It's the difference between a two-second and a fifteen-second failover on a rolling update.

Add the RBAC the lock needs: `get`, `update` and `create` on `leases` in `coordination.k8s.io`, in `academy-build`. Forget it and it fails loudly, in a form you can read at a glance after [lab 19](19-stage-2-and-the-role-you-write-yourself.md).

:white_check_mark: **Expect:** a new image in the registry, and the Deployment rolled out with it at one replica. Its log shows `Successfully acquired lease`.

## Steps

### 1. Answer from source, before running

```sh
cd ~/src/kubernetes && git grep -n 'RenewDeadline\|LeaseDuration\|RetryPeriod\|func (le \*LeaderElector) renew\|tryAcquireOrRenew' \
  -- staging/src/k8s.io/client-go/tools/leaderelection/leaderelection.go
```

Write down two things:

- The values the comments say core clients use for the three durations.
- **What a candidate checks before it decides an existing lease has expired.**

:white_check_mark: **Expect:**

- 15s, 10s and 2s.
- In `tryAcquireOrRenew`, the lease has expired when `observedTime + leaseDurationSeconds` is in the past. `observedTime` is when *this candidate* last saw the record change, on its own clock. The holder's `renewTime` isn't compared with anything. [Lab 29](29-why-the-renew-deadline-is-shorter.md) builds on that detail.

### 2. Scale to two and watch the lock

```sh
kubectl -n academy-build scale deploy academy-operator --replicas=2
kubectl -n academy-build get lease academy-operator -o yaml
kubectl -n academy-build logs -l app=academy-operator --prefix --tail=5
```

:white_check_mark: **Expect:**

- The Lease's `spec` shows `holderIdentity`, `leaseDurationSeconds: 15`, `acquireTime`, `renewTime` and `leaseTransitions`. Run the `get` again and `renewTime` has moved on by about 2s.
- Exactly one replica logs reconciles. The other logs only its attempt to acquire the lease.

### 3. Time a hard failover

A hard failover means the holder dies without releasing anything. Deleting the pod won't do that, even with `--force`: the kubelet still sends `SIGTERM` and gives the container at least 2s, and your `SIGTERM` handler releases the lease. So send `SIGKILL` to the process on the node instead.

Find the holder and its process:

```sh
HOLDER=$(kubectl -n academy-build get lease academy-operator -o jsonpath='{.spec.holderIdentity}' | cut -d_ -f1)
echo $HOLDER
CID=$(ssh zain@10.10.10.131 "sudo crictl ps -q --pod \$(sudo crictl pods -q --name $HOLDER)")
PID=$(ssh zain@10.10.10.131 "sudo crictl inspect -o go-template --template '{{.info.pid}}' $CID")
echo $PID
```

In a second terminal, watch the Lease. Then kill the holder and note the time:

```sh
kubectl -n academy-build get lease academy-operator -w \
  -o custom-columns=HOLDER:.spec.holderIdentity,RENEW:.spec.renewTime,TRANSITIONS:.spec.leaseTransitions
date +%T.%3N; ssh zain@10.10.10.131 "sudo kill -KILL $PID"
```

Time the gap from the kill to the new leader's first reconcile log line.

:white_check_mark: **Expect:** a gap of about the lease duration, 15s, plus up to one retry period. `holderIdentity` changes and `leaseTransitions` goes up by one.

**Why:** nobody released anything. Every candidate, including the restarted container with its new UUID, has to wait until the lease looks stale on its own clock.

### 4. Time a graceful failover

Do it again with a normal pod delete, which sends `SIGTERM`:

```sh
kubectl -n academy-build get lease academy-operator -o jsonpath='{.spec.holderIdentity}{"\n"}'
date +%T.%3N; kubectl -n academy-build delete pod <holder-pod>
```

:white_check_mark: **Expect:** a gap of a second or two, up to about one retry period.

**Why:** `ReleaseOnCancel` cleared the holder on the way out, so the standby took the lease on its next try.

### 5. Read KEP-4355

Answer its question in one sentence: with two candidates of different versions during an upgrade, uncoordinated election picks whichever wins the race. `LeaseCandidate` exists so the *cluster* can pick. Which upgrade goes wrong without it?

:white_check_mark: **Expect:** one sentence naming the upgrade and the wrong leader it gets.

## Takeaway

> A lease that's released fails over in seconds. A lease whose holder died has to expire first, on each candidate's own clock.

**Watch `leaseTransitions` in production.** It counts hand-overs. If it climbs steadily, controllers are losing their leases without dying, usually because the API server is slow enough that renewals miss their deadline. That looks like a crashing controller, but the cause is completely different.

## Write down

- [ ] [The checklist's](../../phases/04-controllers.md#checklist) 4.5 artifact: the three configured durations and both measured gaps.
- [ ] The `leaderelection.go` citation for the renewal loop.
- [ ] Your KEP-4355 sentence.

## Clean up

Leave both replicas running; [lab 29](29-why-the-renew-deadline-is-shorter.md) needs them. **The topology stays.**

??? info "Resource notes"
    A second replica of a small Go binary on `pair`'s worker, sized [by the same rule as the first](../../strands/build-mechanics.md#sizing). It's the phase's largest single addition, and it's under 100 MiB.
