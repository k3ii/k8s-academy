<a id="one-hundred-lines-of-select"></a>
# The whole kubelet, as one `select` over eight channels

!!! abstract "At a glance"
    **You will build:** a one-page annotation of `syncLoopIteration`. It lists every channel the function reads, what feeds that channel, and what the handler does with each message. It also names the two-set reconcile pattern, which is what makes the rest of the kubelet legible, with the code that holds each set.

    **Before you start:** everything in the phase so far. Most of the channels have already produced an event you watched, so you can name them from memory, not from the comments. The reading works on any clone. Step 6 runs on [`pair`](../../strands/lab-topologies.md#pair), continued.

## Why this matters

`pkg/kubelet/kubelet.go` is about 140 KB. Reading it linearly is a waste of a week. `syncLoopIteration` is about 120 lines, and it is the kubelet's entire main loop. [The reading order says so explicitly](../../strands/source-reading.md#area-7-kubelet); take it at its word. This is [objective 1](../../phases/06-kubelet-node.md#objectives), and the phase's most reusable page.

## Steps

### 1. Annotate the `select`

Read `pkg/kubelet/kubelet.go`, **`syncLoopIteration` only** (item 19). For each `case`, answer three things: what type flows on the channel, which component writes to it, and what the handler does with a pod it has never seen before.

```sh
grep -n '^func (kl \*Kubelet) syncLoopIteration' pkg/kubelet/kubelet.go
sed -n '/^func (kl \*Kubelet) syncLoopIteration/,/^}/p' pkg/kubelet/kubelet.go | grep 'case .*<-'
```

:white_check_mark: **Expect:** eight cases: `configCh`, `plegCh`, `syncCh`, the liveness, readiness and startup managers' `Updates()`, `containerManager.Updates()`, and `housekeepingCh`. Four are function arguments. The three probe managers and the container manager are read straight from fields on `kl`.

**Why:** the doc comment above the function numbers five arguments (the four channels and `handler`) and mentions only the liveness manager besides. The code reads more than the comment says. Annotate from the `case` lines, not from the comment.

### 2. Check the handlers for branching on event type

Look at how `configCh` dispatches, then follow `HandlePodAdditions` and `HandlePodUpdates` until they reach the pod workers.

:white_check_mark: **Expect:** `configCh` does switch on `u.Op` (ADD, UPDATE, REMOVE, RECONCILE, DELETE). But the handlers converge: an add, an update, a PLEG event, a probe result and a sync tick all end in the same per-pod sync, which recomputes from the full pod spec rather than applying a delta.

**Why:** that's the same property [P4's controllers](../../phases/04-controllers.md) had. It's why a kubelet that misses a message recovers on the next sync or housekeeping tick instead of drifting. The housekeeping case catches what the others missed: orphaned pods, pods that should have been cleaned up, dropped work. Every reconciler in Kubernetes has this case. It's the least interesting to read and the most important to have.

### 3. Answer the concurrency question from `pod_workers.go`

Read the type comments at the top of `pkg/kubelet/pod_workers.go` (item 20). Read **the comments, not the implementation**. They answer the one question `syncLoopIteration` doesn't: what guarantees two goroutines never sync the same pod at once?

:white_check_mark: **Expect:** a goroutine per pod UID, with a single pending update that newer updates overwrite.

**Why:** that's why a slow pod can't block another pod's sync, but *can* block its own next update indefinitely.

### 4. Name the two sets

The loop keeps two sets and works to close the gap between them:

- the **desired** set: every pod assigned to this node, merged from [the three sources](19-the-mirror-pod-that-will-not-die.md) into one stream of updates;
- the **observed** set: what the runtime actually reports, refreshed by [relist](03-relist-and-the-threshold-it-checks.md).

`syncLoopIteration` is the reconciler between them. It never asks *what changed*; it asks *what is the gap now*. Find the upstream names for these two sets. They're a matched pair of nouns, they appear in [P8's volume manager](../../phases/08-storage.md), and once you have them you'll see the same pair in three other places in the kubelet.

:white_check_mark: **Expect:** both names written down, each with a `file:line`. P8 reads the pattern properly, in the sub-manager that owns its clearest copy. Here you only need the shape and the vocabulary, so P8 is a second sighting, not a first.

### 5. Match each channel to a lab that fired it

:white_check_mark: **Expect:** a lab from this phase beside most of the eight cases. For each case with none, say why you never saw it fire.

### 6. Fire two channels and watch the handlers run

The `SyncLoop` log lines are at verbosity 1 to 4, and the kubelet runs at 0 by default. Raise it to 4 on the worker, then follow the log:

```sh
ssh zain@10.10.10.131 'sudo cp /var/lib/kubelet/kubeadm-flags.env /var/lib/kubelet/kubeadm-flags.env.bak && sudo sed -i "s/^KUBELET_KUBEADM_ARGS=\"/KUBELET_KUBEADM_ARGS=\"--v=4 /" /var/lib/kubelet/kubeadm-flags.env && sudo systemctl restart kubelet'
ssh zain@10.10.10.131 'sudo journalctl -u kubelet -f | grep --line-buffered probe-me' &
kubectl -n default run probe-me --image=registry.k8s.io/e2e-test-images/agnhost:2.47 \
  --overrides='{"spec":{"nodeName":"pair-worker","containers":[{"name":"probe-me","image":"registry.k8s.io/e2e-test-images/agnhost:2.47","args":["netexec","--http-port=8080"],"livenessProbe":{"httpGet":{"path":"/healthz","port":8081},"periodSeconds":5,"failureThreshold":2}}]}}'
```

The liveness probe points at a port nothing listens on, so it fails on schedule.

:white_check_mark: **Expect:** `SyncLoop ADD` with the pod's name (from `configCh`), then about ten seconds later `SyncLoop (probe)` with `probe="liveness" status="unhealthy"` (from the liveness manager's channel), then the container restart.

## Takeaway

> The kubelet's main loop is one `select` that reconciles a desired set of pods against an observed one. Every channel just says "look at this pod again".

## Write down

- [ ] The eight-case annotation, with the writer of each channel named.
- [ ] The two set names, with a `file:line` for each.
- [ ] One sentence connecting the pattern to the level-triggered reconcile from [P4](../../phases/04-controllers.md).

## Clean up

```sh
kubectl delete pod probe-me --now
ssh zain@10.10.10.131 'sudo cp /var/lib/kubelet/kubeadm-flags.env.bak /var/lib/kubelet/kubeadm-flags.env && sudo systemctl restart kubelet'
kill %1
```

**The topology stays.** [The observability stack](25-the-stack-that-must-not-be-evicted.md) goes on next.
