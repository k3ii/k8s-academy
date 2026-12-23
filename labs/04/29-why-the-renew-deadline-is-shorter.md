<a id="why-the-renew-deadline-is-shorter"></a>
# Why the renew deadline is shorter than the lease, and the window it does not close

!!! abstract "At a glance"
    **You will learn:** [the checklist's](../../phases/04-controllers.md#checklist) third falsifiable claim. `RenewDeadline` is shorter than `LeaseDuration` so that a leader **stops acting before anyone else is entitled to start**, and `client-go` refuses a configuration where that isn't true. But the ordering bounds a window; it doesn't remove it. Freeze a leader for longer than the lease and you can watch two processes both believe they lead. What stops the second write isn't the lease at all.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with [the two-replica operator from lab 28](28-two-replicas-one-lease.md) running. The lab ends on [the 409 you asserted in `envtest`](16-envtest-is-a-real-apiserver.md).

## Why this matters

Leader election is easy to read as a guarantee that only one process ever writes. It isn't. A leader that stalls can wake up still believing it leads, and act before it notices. This lab makes that window happen on purpose, then shows what actually keeps it harmless: optimistic concurrency and deterministic names, which you already built. After this, [4.C3](30-4c3-two-replicas-no-leader-election.md) removes the lease entirely.

## Setup

### 1. Find the leader's process

The victim must be a process you can freeze, so find the leader's container and its PID on the worker. Both replicas run there, so select the holder's pod by name, not by container name:

```sh
HOLDER=$(kubectl -n academy-build get lease academy-operator -o jsonpath='{.spec.holderIdentity}' | cut -d_ -f1)
kubectl -n academy-build get pod $HOLDER -o wide          # which node
CID=$(ssh zain@10.10.10.131 "sudo crictl ps -q --pod \$(sudo crictl pods -q --name $HOLDER)")
PID=$(ssh zain@10.10.10.131 "sudo crictl inspect -o go-template --template '{{.info.pid}}' $CID")
echo $PID
```

:white_check_mark: **Expect:** the pod is on `10.10.10.131`, and `$PID` is a single number.

**Why:** `SIGSTOP` freezes a process without telling it anything. No signal handler runs, no context is cancelled, no lease is released. It's the closest the lab gets to the three real causes: a stop-the-world GC pause, a blocked syscall, or a node that briefly stops scheduling the process.

## Steps

### 1. Answer from source, and predict

```sh
cd ~/src/kubernetes && git grep -n 'must be greater\|JitterFactor =\|func NewLeaderElector' \
  -- staging/src/k8s.io/client-go/tools/leaderelection/leaderelection.go
```

Find the duration checks `NewLeaderElector` makes. Then, before running anything, predict what happens with `LeaseDuration: 5s, RenewDeadline: 6s`: an error at construction, an error at acquisition, or a leader that thrashes.

:white_check_mark: **Expect:** five checks. Two are about ordering: `leaseDuration must be greater than renewDeadline`, and `renewDeadline must be greater than retryPeriod*JitterFactor`, with `JitterFactor = 1.2`. The other three require each duration to be greater than zero.

**Why:** the full ordering is `JitterFactor × RetryPeriod < RenewDeadline < LeaseDuration`. The jitter term matters because retries are spread out by up to that factor.

### 2. Try the bad pair

Set `LeaseDuration: 5s, RenewDeadline: 6s`, rebuild, redeploy one replica, and read its log.

:white_check_mark: **Expect:** it fails at construction. `RunOrDie` panics with `leaseDuration must be greater than renewDeadline`, and the pod goes into `CrashLoopBackOff`.

**Why:** the library refuses the configuration outright. That's a stronger guarantee than a runtime check, and it's worth citing exactly.

### 3. Put the durations back, then freeze the leader

Restore 15s/10s/2s, redeploy both replicas, and repeat the setup to find the new leader's PID. Then freeze it and watch the standby:

```sh
ssh zain@10.10.10.131 "sudo kill -STOP $PID"
date +%T.%3N
kubectl -n academy-build get lease academy-operator -w
```

:white_check_mark: **Expect:** the standby takes the lease after roughly the lease duration. `holderIdentity` changes and `leaseTransitions` goes up by one.

**Why:** a frozen process can't release anything, so the standby has to wait for the lease to look stale.

### 4. Wake the old leader

Only after the standby holds the lease, wake the old leader and watch both logs at once:

```sh
date +%T.%3N; ssh zain@10.10.10.131 "sudo kill -CONT $PID"
kubectl -n academy-build logs -l app=academy-operator --prefix -f --tail=20
```

:white_check_mark: **Expect:** the woken process carries on where it was. It may run a reconcile, with writes, before its renewal loop gets a turn. Then the loop reads the Lease, sees another holder, calls `OnStoppedLeading`, and the process exits.

**Why:** for that window there were two leaders. The woken process couldn't check anything while it was frozen. When it wakes, its workers and its renewal loop race, and the workers can win. No duration tuning removes that window.

### 5. Freeze it again, with work to lose

Repeat steps 3 and 4. This time, while the leader is frozen, `kubectl patch` an `Ensemble`'s `spec.voices`, so both processes have a reason to write the moment it wakes.

:white_check_mark: **Expect:** the second write mostly doesn't corrupt anything. Look in the woken process's log for a `409 Conflict` (`the object has been modified`) or an `AlreadyExists`.

**Why:** the reason has nothing to do with leader election. The woken leader holds a stale object, so its update carries a stale `resourceVersion` and the API server rejects it with a 409. That's [the assertion you wrote in `envtest`](16-envtest-is-a-real-apiserver.md). Where it would have created a child, [the deterministic name](22-expectations-or-over-create.md) turns the second create into an `AlreadyExists`, not a duplicate.

## Takeaway

> Leader election reduces how often two writers collide. Optimistic concurrency and deterministic naming are what make a collision harmless.

A controller that relies on the lease for correctness has a bug that shows up on a bad afternoon, not in a test. The ordering `JitterFactor × RetryPeriod < RenewDeadline < LeaseDuration` makes the window *rare*. The rest of the operator has to survive it.

## Write down

- [ ] The construction error with its `file:line`.
- [ ] The freeze and wake timestamps, and the gap between waking and exiting.
- [ ] One sentence naming what stopped the second writer in step 5.

??? question "Check yourself"
    The lease doesn't fence writes: the API server never checks who holds it. What would a real fence need?

    ??? success "Answer"
        A token the server checks on every write, such as a number that only increases with each new holder, so a write from an old holder is rejected. The Lease API has nothing like that. `resourceVersion` gives you a fence per object, which is why the 409 is what saved step 5.

## Clean up

Make sure no process is left stopped. The old PID should be gone, because the woken process exited. If it still exists, it must not show `T`:

```sh
ssh zain@10.10.10.131 "ps -o pid,stat,cmd -p $PID"
```

Delete the Ensembles you patched. **The topology stays.** [The drill](30-4c3-two-replicas-no-leader-election.md) removes the lease next.

??? info "Resource notes"
    No new workload. A frozen process keeps its memory and releases nothing. That's the worst case for the arithmetic, and it's still one small Go binary.
