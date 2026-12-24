<a id="evicted-or-oomkilled"></a>
# The same node, the same pod spec, two different killers — decided by allocation speed

!!! abstract "At a glance"
    **You will learn:** whether a pod is evicted by the kubelet or killed by the kernel is not a property of the pod, its QoS class or the threshold. It is a race between how fast memory is taken and how fast the eviction manager can act. Change only the allocation rate and you change the killer.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, worker only, with the aggressive `evictionHard` from [lab 12](12-an-eviction-you-configured.md) still in place. You need [lab 13's](13-faster-than-housekeeping.md) reaction latency and [drill 6.C3](09-6c3-who-killed-the-pod.md) for what a kernel kill looks like from outside.

## Why this matters

This is [objective 4](../../phases/06-kubelet-node.md#objectives), and the phase's one lab that is purely about telling two things apart. The kubelet polls every 10 seconds. Anything that fills the node faster than that meets the kernel first. The procedure you build here is what you will use at work on a dead pod with no context.

:warning: **This is the phase's deliberate cascade.** Run B can make the worker unresponsive. Read step 3's warning before you start it.

## Setup

### 1. Have the forensic commands ready

Keep the forensic commands from [6.C3](09-6c3-who-killed-the-pod.md) in a shell on the worker. You run them against both outcomes.

:white_check_mark: **Expect:** a shell open on `.131`, and `kubectl` working from your workstation.

## Steps

### 1. Run A, slow: give the kubelet time

```sh
kubectl create ns killer
kubectl -n killer apply -f - <<'EOF2'
apiVersion: v1
kind: Pod
metadata: {name: slow, labels: {rate: slow}}
spec:
  nodeName: pair-worker
  containers:
  - name: c
    image: busybox:1.36
    command: ["sh","-c","i=0; while true; do dd if=/dev/zero of=/fill/$i bs=1M count=16 2>/dev/null; i=$((i+1)); sleep 5; done"]
    volumeMounts: [{name: fill, mountPath: /fill}]
  volumes: [{name: fill, emptyDir: {medium: Memory}}]
EOF2
```

:white_check_mark: **Expect:** `slow` `Running`, then after some minutes `Failed`.

### 2. Answer the six questions for run A

| Question | Where the answer is |
|---|---|
| Is the pod object still there? | `kubectl -n killer get pods` |
| What is `status.reason`? | `kubectl -n killer get pod <n> -o jsonpath='{.status.reason}'` |
| What is in `lastState.terminated`? | the same object's `containerStatuses` |
| Did `restartCount` move? | the same |
| Is there an `Evicted` event, and who is the source? | `kubectl -n killer get events` |
| Did the kernel log an OOM? | `ssh zain@10.10.10.131 'sudo dmesg | tail -30'` |

And the one that names the killer:

```sh
ssh zain@10.10.10.131 'sudo journalctl -u kubelet --since "-3 min" | grep -i -e eviction -e oom'
```

:white_check_mark: **Expect:** `Failed` / `Evicted`, the pod object kept, no restart, an `Evicted` event from the kubelet, a node condition that flipped, an eviction decision in the log, and nothing in `dmesg`.

### 3. Run B, fast: don't give it time

```sh
kubectl -n killer delete pod slow --now
kubectl -n killer apply -f - <<'EOF2'
apiVersion: v1
kind: Pod
metadata: {name: fast, labels: {rate: fast}}
spec:
  nodeName: pair-worker
  containers:
  - name: c
    image: busybox:1.36
    command: ["sh","-c","i=0; while true; do dd if=/dev/zero of=/fill/$i bs=1M count=64 2>/dev/null; i=$((i+1)); done"]
    volumeMounts: [{name: fill, mountPath: /fill}]
  volumes: [{name: fill, emptyDir: {medium: Memory}}]
EOF2
```

:white_check_mark: **Expect:** the worker's free memory gone within seconds, well inside one 10-second poll.

:warning: **If the worker becomes unresponsive** rather than recovering, `ssh hopper` and reset that guest alone. Do **not** destroy the topology: that costs a re-provision and loses the Chaos Mesh install from [lab 8](08-chaos-mesh-at-582mi.md). The control plane keeps the API server, so `kubectl` keeps working even with the worker wedged.

### 4. Answer the same six questions for run B

Use the table and the `journalctl` command from step 2, with `fast` as the pod name.

:white_check_mark: **Expect:**

- a kernel OOM report in `dmesg`, before any eviction decision;
- `lastState.terminated.reason: OOMKilled` with exit code 137 and `restartCount` moving, **or** a report naming a different victim entirely;
- very likely an eviction **after** the kill: `status.reason: Evicted` on a pod whose `lastState` already says `OOMKilled`.

**Why:** killing the writer doesn't free a memory-backed `emptyDir`. Its pages stay until the volume is torn down, so the node is still below the threshold at the next poll, and the kubelet finishes the job. The order, kernel kill first and then eviction, is what names the first killer. Use the timestamps.

If the kernel picked a *neighbour* rather than your hog, the run didn't fail. That is the badness arithmetic from [lab 7](07-oom-score-adj-from-the-formula.md) doing its job on a node with no per-pod limit to contain the damage. Write it down: it is the strongest argument for setting limits you will meet in this phase.

### 5. Separate reporting a kill from performing one

Read the kubelet log for run B closely.

:white_check_mark: **Expect:** lines that mention the OOM or the dead container, and no eviction decision before the kernel kill.

**Why:** **reporting a kill and performing one produce log lines that look alike and mean opposite things.** Separating them is the skill this lab exists to build.

### 6. Check why the kubelet survived

```sh
ssh zain@10.10.10.131 'cat /proc/$(pidof kubelet)/oom_score_adj'
```

:white_check_mark: **Expect:** `-999`. The node's most important process protects itself with the same one-integer mechanism your pods use.

## Takeaway

> The kubelet acts once per poll. Memory taken faster than that meets the kernel first, whatever the pod's class.

## Write down

- [ ] The six-row comparison table for both runs.
- [ ] The deciding factor, in one sentence.
- [ ] The discrimination procedure: **given a dead pod and no context, the ordered checks that name the killer.** That is [the checklist's 6.3 item](../../phases/06-kubelet-node.md#checklist).

## Clean up

```sh
kubectl delete ns killer
kubectl get node pair-worker -o jsonpath='{range .status.conditions[*]}{.type}={.status}{"\n"}{end}'
kubectl -n chaos-mesh get pods -o wide
```

All pressures should be `False` after the transition period. Chaos Mesh runs on the worker, so check its pods are `Running` again; run B may have killed or evicted them. **Leave the kubelet configuration in place** for now. **The topology stays.**

??? info "Resource notes"
    This lab is sized to produce a cascade. Run B takes memory faster than the manager can respond on a 2048MB node; that is the experiment, not an accident. It is contained to the worker guest. The worker also carries Chaos Mesh's controller, DNS server and daemon (about 326Mi of requests), so they are in the blast radius too.
