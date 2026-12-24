<a id="the-lease-changes-hands"></a>
# Both artifacts, two replicas each, and a lease with a transition count

!!! abstract "At a glance"
    **You will build:** leader election for **both** schedulers, and the evidence that it works: a `Lease` whose `holderIdentity` changes and whose `leaseTransitions` increments when the holder dies. You measure it once for the hand-written scheduler and once for the framework one. This completes [stage 2](../../strands/build-mechanics.md#two-stages) for both rows of [the artifact table](../../strands/build-mechanics.md#artifact-table).

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with both deployments: [the second scheduler](30-a-second-scheduler-by-schedulername.md) and [the two-profile process](31-a-profile-not-a-binary.md). The lease mechanism was built and timed in [P4 module 4.5](../../phases/04-controllers.md#m4-5) and isn't re-derived here. What's new is that the thing made singular is a *scheduler*, and getting it wrong has a different consequence. This is the **last lab on `pair`**; [the next one](33-forge-back-down-and-workhorse-up.md) destroys it.

## Why this matters

You proved in [5.C4](10-5c4-two-schedulers-one-pod.md) that two schedulers can't double-bind a pod, because the API server refuses the second write. So leader election isn't about the bind. It's about the decisions before the bind, and the cache that holds them. A failover also has a real cost you can time: the gap in which nobody schedules.

## Steps

### 1. Answer why a scheduler needs this at all

Correctness is already guaranteed by the API server. State precisely what leader election buys a scheduler. Two answers are defensible, and both are about waste rather than safety. A third is about `assume`, and it's the interesting one.

:white_check_mark: **Expect:** three written answers:

- Two schedulers score every pod twice: duplicated work at cluster scale.
- The loser's wasted cycle isn't free: it ends in a refused bind and a retry.
- Each scheduler holds its **own** cache of pods it has decided but not yet seen bound. Those caches disagree, so two schedulers can both believe they placed a pod on a node that only had room for one.

**Why:** **the API server prevents the double bind. It doesn't prevent the double *decision*, and the double decision is what over-commits nodes.** That's the failure you produced by hand in [lab 11](11-what-assume-buys.md), reached from a different direction.

### 2. Add leader election to artifact 1

Use `client-go`'s `leaderelection` package with a `LeaseLock` in `academy-build`. Take the identity from the pod name through the downward API, plus a per-process suffix (`kube-scheduler` appends a UUID). Add the `leases` permissions to its ClusterRole. Rebuild, push, and scale to two:

```sh
kubectl -n academy-build scale deployment toy-scheduler --replicas=2
kubectl -n academy-build get lease
```

:white_check_mark: **Expect:** one lease for `toy-scheduler`, held by one of the two pods. The other pod logs that it's waiting to acquire.

:warning: **If the identity is the bare pod name**, a container restarted inside the same pod finds its own name on the lease and resumes leading at once. The kill in step 5 then measures a container restart, not a failover.

### 3. Add leader election to artifact 2

The framework scheduler needs no code at all. It's three lines of configuration:

```yaml
leaderElection:
  leaderElect: true
  resourceNamespace: academy-build
  resourceName: concentrate-scheduler
```

Update the ConfigMap, restart, and scale to two. Check that its ServiceAccount can write leases:

```sh
kubectl auth can-i --as=system:serviceaccount:academy-build:concentrate-scheduler -n academy-build create leases
kubectl auth can-i --as=system:serviceaccount:academy-build:concentrate-scheduler -n academy-build update leases
```

:white_check_mark: **Expect:** a `concentrate-scheduler` lease in `academy-build`. Both `can-i` answers are `yes` once you've added the rule. You'll have missed it in [lab 31](31-a-profile-not-a-binary.md), because nothing needed it then.

### 4. Watch a graceful handover on each

In one session, watch the leases:

```sh
while :; do kubectl -n academy-build get lease -o custom-columns=\
NAME:.metadata.name,HOLDER:.spec.holderIdentity,TRANSITIONS:.spec.leaseTransitions,RENEW:.spec.renewTime; sleep 1; done
```

In another, delete the holder:

```sh
kubectl -n academy-build delete pod <the holder> --wait=false
```

:white_check_mark: **Expect:** the holder changes within a second or two, and `TRANSITIONS` goes up by one.

**Why:** a deleted pod gets `SIGTERM`. `kube-scheduler` sets `ReleaseOnCancel`, so it clears the lease on the way out and the standby takes it on its next retry. Your artifact 1 does the same only if you set `ReleaseOnCancel` too.

### 5. Then the ungraceful version

This is the one that produces the real number. `kubectl delete --grace-period=0 --force` doesn't do it: the kubelet still sends `SIGTERM`, and the holder still releases. Kill the process with `SIGKILL` on the worker instead, as in [P4 lab 28](../04/28-two-replicas-one-lease.md):

```sh
LEASE=concentrate-scheduler   # then repeat with the toy-scheduler lease
HOLDER=$(kubectl -n academy-build get lease $LEASE -o jsonpath='{.spec.holderIdentity}' | cut -d_ -f1)
CID=$(ssh zain@10.10.10.131 "sudo crictl ps -q --pod \$(sudo crictl pods -q --name $HOLDER)")
PID=$(ssh zain@10.10.10.131 "sudo crictl inspect -o go-template --template '{{.info.pid}}' $CID")
date +%T.%3N; ssh zain@10.10.10.131 "sudo kill -KILL $PID"
```

:white_check_mark: **Expect:** the holder changes after roughly the lease duration (15 seconds by default for `kube-scheduler`), not in a second or two.

**Why:** a killed process can't release the lease. The standby has to wait until the lease expires. The numbers should match what you measured in [P4](../../phases/04-controllers.md#m4-5). If they don't, the configuration differs, and finding out how is worth more than the measurement.

### 6. Measure what the cluster lost during the gap

Kill the `toy-scheduler` holder as in step 5. With it dead and the standby not yet leading, submit pods and time how long they stay pending:

```sh
date +%T.%N; kubectl -n sched-lab create deployment gap --image=registry.k8s.io/pause:3.9 --replicas=5 \
  --dry-run=client -o yaml | sed 's/^      containers:/      schedulerName: toy-scheduler\n      containers:/' | kubectl -n sched-lab apply -f -
kubectl -n sched-lab get pods -l app=gap -o wide -w
```

:white_check_mark: **Expect:** five pods `Pending` with no events until the standby leads, then all five bound within a second or so.

### 7. Answer the third part of step 1 from evidence

What does the standby hold about the ex-leader's assumed pods when it takes over, and what does it do about it?

:white_check_mark: **Expect:** nothing. The standby starts with an empty cache and rebuilds it from the informers. For a moment it holds no record of pods that were bound just before.

**Why:** that's the same catch-up you saw in [5.C4](10-5c4-two-schedulers-one-pod.md), and it's the honest cost of a failover.

## Takeaway

> The API server stops a double bind. Leader election stops a double decision. Only a dead holder makes you wait for the lease to expire.

## Write down

- [ ] The three answers from step 1.
- [ ] The two transition counts.
- [ ] The graceful and `SIGKILL` handover times for both artifacts.
- [ ] The pending time from step 6.

## Clean up

**The build half ends here.** Push both build trees to the repository. Everything on `forge` becomes irrelevant in the next lab, and the images in the registry are the only thing that crosses:

```sh
cd ~/src/k8s-academy && git add build/05-scheduler-clientgo build/05-plugin && git commit -m 'P5 build artifacts' && git push
curl -s http://forge.lab:5000/v2/_catalog
kubectl -n sched-lab delete deployment gap
```

Confirm both images are listed. **The topology goes:** [the next lab](33-forge-back-down-and-workhorse-up.md) destroys `pair`, resizes `forge` back down and provisions `workhorse`.

??? info "Resource notes"
    Four scheduler pods instead of two on `pair`, briefly. This is the phase's peak in-cluster process count, and it's still small. 7.5GB total, 2.0GB margin.
