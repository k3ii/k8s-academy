<a id="the-same-kill-a-different-graceful"></a>
# The same kill, and where the framework actually helps

!!! abstract "At a glance"
    **You will learn:** under `SIGKILL`, the `kubebuilder` operator behaves **exactly like** the hand-wired one, because nothing in `controller-runtime` survives a `SIGKILL` either. The difference shows up under `SIGTERM`, and it's an orderly exit, not a correctness gain. Port [the `--delta-mode` bug](17-4c1-kill-it-mid-reconcile.md) into artifact 2 and the framework doesn't save it. That's the sentence this whole phase has been building toward.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with artifact 1 scaled to zero and [artifact 2 running from lab 31](31-scaffold-the-same-operator.md). This repeats [4.C1's](17-4c1-kill-it-mid-reconcile.md) measurements exactly, against artifact 2.

## Why this matters

"The framework handles shutdown for you" is usually said as if it were a correctness claim. This lab separates the two. You kill both operators the same way and compare, so any difference belongs to `controller-runtime`. You also name the pieces of machinery the framework adds, each against the hand-written line it replaces. That sets up [the full diff in lab 33](33-the-diff.md).

## Setup

### 1. Port both flags

- `--slow-reconcile=<d>`, as instrumentation: sleep `d` between creating one child and the next.
- `--delta-mode`, which computes the new child count from `new.spec.voices - old.spec.voices` instead of from cluster state.

The second one is harder to write in `controller-runtime`. `Reconcile(ctx, req)` hands you a name and nothing else, so you have to go out of your way to keep the previous value, for example in an update predicate. **That difficulty is itself a finding.** Write down how much work the framework made you do to write the bug, and note that it didn't refuse.

:white_check_mark: **Expect:** `go build ./...` succeeds with both flags.

### 2. Build a binary you can signal

`make run` runs `go run`, and a signal sent to `go run` doesn't reliably reach the program it started. Build the binary instead, so `$!` is the operator itself. Stop `make run` first:

```sh
cd ~/k8s-academy/build/04-operator-kubebuilder
make build            # writes bin/manager
```

:white_check_mark: **Expect:** `bin/manager` exists, and no `make run` is left running.

### 3. Create the test object

```sh
kubectl apply -f - <<'YAML'
apiVersion: academy.k3ii.dev/v1alpha1
kind: Ensemble
metadata: {name: kill-me, namespace: default}
spec: {voices: 3, registryNamespace: academy-registry}
YAML
```

:white_check_mark: **Expect:** after starting `bin/manager` once, three `kill-me-voice-N` ConfigMaps in `default`.

## Steps

### 1. Repeat 4.C1 against the level version

Kill it with `SIGKILL` while a slow reconcile is in flight, then restart it unchanged:

```sh
./bin/manager --slow-reconcile=3s &
OP=$!
kubectl patch ensemble kill-me --type=merge -p '{"spec":{"voices":7}}'
sleep 4 && kill -KILL $OP
kubectl get cm -l academy.k3ii.dev/ensemble=kill-me --no-headers | wc -l    # partial
./bin/manager &
sleep 5 && kubectl get cm -l academy.k3ii.dev/ensemble=kill-me --no-headers | wc -l
```

:white_check_mark: **Expect:** a partial count after the kill, then 7 after the restart. `status.readyVoices` reaches 7.

### 2. Repeat it against `--delta-mode`

Reset to three voices and let it settle. Stop the running copy (`pkill -f bin/manager`), restart with `--delta-mode --slow-reconcile=3s`, patch to seven, and kill it at the same moment. Then restart it in delta mode and wait as long as you like.

:white_check_mark: **Expect:** the count stops short of 7 and stays there, with no error and no event. That's [4.C1's](17-4c1-kill-it-mid-reconcile.md) result, with no difference at all.

**Why:** a framework doesn't make a wrong reconcile right. If you'd met `kubebuilder` first, you'd probably have believed it did.

### 3. Send `SIGTERM` mid-reconcile, and time it

Now the part that isn't a repeat. Stop any running copy with `pkill -f bin/manager`. Start the level version, reset `kill-me` to three voices, let it settle, and stop it again. Then:

```sh
./bin/manager --slow-reconcile=3s 2>&1 | tee /tmp/sigterm-kb.log &
sleep 2
OP=$(pgrep -f bin/manager)
kubectl patch ensemble kill-me --type=merge -p '{"spec":{"voices":7}}'
sleep 4; date +%T.%3N; kill -TERM $OP; while kill -0 $OP 2>/dev/null; do sleep 0.1; done; date +%T.%3N
kubectl get cm -l academy.k3ii.dev/ensemble=kill-me --no-headers | wc -l
```

Read the log lines between the signal and the exit.

:white_check_mark: **Expect:** the log shows `Shutdown signal received, waiting for all workers to finish`, then `All workers finished`. The process exits once the in-flight `Reconcile` returns, well inside 30s. The count is still partial.

**Why:** `ctrl.SetupSignalHandler()` cancels the manager's context on the first `SIGTERM` (a second signal exits at once). Each controller then waits for its workers to return, bounded by `GracefulShutdownTimeout` (30s by default). But the context your `Reconcile` holds is the one that was just cancelled, so its next API call fails with `context canceled`. The framework waits for the reconcile to *return*; it doesn't let it *finish the work*. The restart picks up the rest, exactly as it did after `SIGKILL`.

### 4. Find the machinery in source

Run this from the project directory, so `go list` finds the exact version you build against:

```sh
cd $(go list -m -f '{{.Dir}}' sigs.k8s.io/controller-runtime)/pkg && \
  grep -rn 'GracefulShutdownTimeout\|SetupSignalHandler\|func (cm \*controllerManager) engageStopProcedure' manager/ | head
grep -rn 'DefaultTypedControllerRateLimiter\|MaxConcurrentReconciles' controller/ internal/controller/ | head
```

:white_check_mark: **Expect:** `SetupSignalHandler` in `manager/signals/signal.go`, `engageStopProcedure` and the 30s default in `manager/internal.go`, and the rate limiter default and `MaxConcurrentReconciles` in `controller/controller.go`.

Name three pieces of machinery, each against the hand-written line it replaces:

- **The shared cache on the manager:** one informer per GVK, shared by every controller registered with it. In artifact 1 you built two event sources, and you'd have built a third by hand for a third watch.
- **The default rate limiter:** `workqueue.DefaultTypedControllerRateLimiter`, the same exponential-plus-bucket shape you [predicted the gaps for](07-the-hot-loop-and-the-backoff-that-hides-it.md). It's wired in by default rather than by you remembering to. This is the one place the framework prevents a real bug you already caused on purpose.
- **`MaxConcurrentReconciles`:** one field, where artifact 1 had a worker count and a `Done()` you had to remember.

### 5. Send the same `SIGTERM` to artifact 1

Stop artifact 2 first. Then build artifact 1 on `forge` and repeat step 3 against it:

```sh
cd ~/k8s-academy/build/04-operator-clientgo
go build -o /tmp/operator ./cmd/operator
/tmp/operator --kubeconfig=$HOME/.kube/config --slow-reconcile=3s -v=2 2>&1 | tee /tmp/sigterm-cg.log &
```

Compare the two logs side by side.

:white_check_mark: **Expect:** artifact 1 probably exits at once, mid-reconcile, unless you wrote a drain yourself. Both restart to the right count.

**Why:** what `controller-runtime` bought is an orderly exit. No reconcile is cut off mid-request, and with `LeaderElectionReleaseOnCancel` the lease goes back at once, so a rolling update has fewer seconds of no leader. It didn't buy correctness: step 1 proved the restart was already safe.

## Takeaway

> `controller-runtime` made shutdown more orderly. Level-triggered reconciliation is what made it safe, and you wrote that part in both.

## Write down

- [ ] The child counts and statuses from steps 1 and 2.
- [ ] The `SIGTERM` timings and log lines for both artifacts.
- [ ] The three pieces of machinery, each with its `file:line`.
- [ ] One sentence separating what `controller-runtime` made *safer* from what it made *faster*.

## Clean up

Delete `kill-me` and confirm its ConfigMaps and registry key are gone. Make sure `/tmp/operator` isn't running, then restart artifact 2:

```sh
kubectl delete ensemble kill-me
kubectl get cm -l academy.k3ii.dev/ensemble=kill-me
kubectl -n academy-registry get configmap ensemble-registry -o jsonpath='{.data}' ; echo
pkill -f /tmp/operator
cd ~/k8s-academy/build/04-operator-kubebuilder && make run
```

**The topology stays.** [The diff](33-the-diff.md) needs both trees present and both operators buildable.

??? info "Resource notes"
    No change. It's the same binary under a different signal.
