<a id="4c1-kill-it-mid-reconcile"></a>
# 4.C1 — SIGKILL mid-`syncHandler`, twice, with one flag changed

!!! abstract "At a glance"
    **You will learn:** the level-triggered operator converges after being killed at the worst possible moment. The same operator with one changed line does not, permanently and silently. Killing it once proves nothing. **Killing both versions is the proof**, because only the second run shows what the guarantee is made of.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, with [the hand-wired operator](15-the-hand-wired-loop.md) passing [its gate](16-envtest-is-a-real-apiserver.md) and `alpha` at three voices. The operator runs on [`forge`](../../strands/lab-topologies.md#build-guest).

## Why this matters

This is chaos drill [4.C1](../../phases/04-controllers.md#chaos), [the capstone's](../../phases/04-controllers.md#capstone) restart test, and the reason the operator is the phase's centre. A workqueue lives in memory, so a kill loses it. What survives is what's in etcd. This drill shows that a reconcile whose inputs live in etcd loses nothing, and one whose inputs live in the event loses work for good.

## Setup

### 1. Add two flags, and keep them afterwards

- `--slow-reconcile=<d>`: sleep `d` between creating one child and the next. This widens the kill window from microseconds to something a human can hit. It's instrumentation, not a bug.
- `--delta-mode`: in the `Ensemble` update handler, compute `new.spec.voices - old.spec.voices` and create exactly that many children, instead of reading `spec.voices` and reconciling to it. The add handler does nothing in this mode. **This is the bug, as the four-line version a reasonable person writes on a Tuesday**, and it's the whole content of the drill.

:white_check_mark: **Expect:** both flags parse, and with neither set the operator behaves exactly as in [lab 15](15-the-hand-wired-loop.md).

### 2. Build a binary you can kill

```sh
cd ~/src/k8s-academy/build/04-operator-clientgo
go build -o bin/operator ./cmd/operator
pkill -f cmd/operator; pkill -x operator
kubectl -n academy-lab get configmaps -o name | grep -c alpha-voice
```

:white_check_mark: **Expect:** the build succeeds, no operator is left running, and the count is `3`.

**Why a binary:** `go run` compiles to a temporary file and runs it as a **child** process. `$!` is then the `go` tool's PID, and `kill -9` on it leaves the operator itself running. A second operator started beside it would finish the work and prove nothing.

The escape hatch is the operator itself. With `--delta-mode` off, restarting it repairs any state either run leaves behind.

## Steps

### 1. Level-triggered run: kill it mid-reconcile

```sh
bin/operator --kubeconfig=$HOME/.kube/config --slow-reconcile=3s -v=2 &
OP=$!
sleep 3   # let the caches sync
kubectl -n academy-lab patch ensemble alpha --type=merge -p '{"spec":{"voices":8}}'
sleep 4 && kill -9 $OP
kubectl -n academy-lab get configmaps -o name | grep -c alpha-voice
```

:white_check_mark: **Expect:** a partial count, about `5`: some new children, not all eight.

### 2. Restart it, unchanged

```sh
bin/operator --kubeconfig=$HOME/.kube/config -v=2 &
OP=$!
sleep 5 && kubectl -n academy-lab get configmaps -o name | grep -c alpha-voice
```

:white_check_mark: **Expect:** `8`, within one reconcile of the restart, and `status.readyVoices: 8`.

**Why:** nothing was replayed. The informer's initial list produced an `Ensemble` whose spec said eight and whose world had five. The same arithmetic that ran the first time ran again.

### 3. Delta-mode run: kill it at the same moment

Reset to three voices with the level operator still running, then restart in delta mode:

```sh
kubectl -n academy-lab patch ensemble alpha --type=merge -p '{"spec":{"voices":3}}'
sleep 3 && kubectl -n academy-lab get configmaps -o name | grep -c alpha-voice   # 3
kill $OP
bin/operator --kubeconfig=$HOME/.kube/config --delta-mode --slow-reconcile=3s -v=2 &
OP=$!
sleep 3
kubectl -n academy-lab patch ensemble alpha --type=merge -p '{"spec":{"voices":8}}'
sleep 4 && kill -9 $OP
kubectl -n academy-lab get configmaps -o name | grep -c alpha-voice
```

:white_check_mark: **Expect:** `3` after the reset, then about `5` after the kill, as in step 1.

### 4. Restart it in delta mode, and wait as long as you like

```sh
bin/operator --kubeconfig=$HOME/.kube/config --delta-mode -v=2 &
OP=$!
sleep 30 && kubectl -n academy-lab get configmaps -o name | grep -c alpha-voice
kubectl -n academy-lab get ensemble alpha -o jsonpath='{.spec.voices} {.status.readyVoices}{"\n"}'
```

:white_check_mark: **Expect:** still about `5`, and it stays there. `spec.voices` is 8.

**Why:** there's **no error, no event, no condition and no retry.** The operator is healthy, its queue is empty, and it's waiting for an update that already happened. The only way back is another write to the object, which in production means a human noticing. That's what "lost work" means, and it's the failure the gate exists to keep out of [P5](../../phases/05-scheduler.md).

## Takeaway

> **Every guarantee in this phase reduces to keeping the reconcile's inputs on the server side of the process boundary.**

The line that separates the two runs is one you can point at. The reconcile's input is either `spec.voices`, a fact that survives a restart because it's in etcd, or `new − old`, a fact that exists only in the delivery.

## Write down

- [ ] The two child counts after each restart.
- [ ] How long run 1 took to converge after the restart.
- [ ] The citation [the capstone](../../phases/04-controllers.md#capstone) requires: the requeue-on-error line in your worker loop, and one sentence on why level-triggered reconciliation makes the restart safe *without* the queue needing to be durable.

## Clean up

Restart the operator without `--delta-mode`, confirm eight children, then set `spec.voices` back to 3:

```sh
kill $OP
bin/operator --kubeconfig=$HOME/.kube/config -v=2 &
sleep 5 && kubectl -n academy-lab get configmaps -o name | grep -c alpha-voice   # 8
kubectl -n academy-lab patch ensemble alpha --type=merge -p '{"spec":{"voices":3}}'
```

**Keep both flags in the code.** [Lab 32](32-the-same-kill-a-different-graceful.md) runs this same drill against the `kubebuilder` operator, and the comparison needs the identical window. The operator stays running, and the topology stays up.

??? info "Resource notes"
    Nothing new. `--slow-reconcile` makes reconciles longer, not larger.
