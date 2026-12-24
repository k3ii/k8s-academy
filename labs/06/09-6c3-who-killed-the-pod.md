<a id="6c3-who-killed-the-pod"></a>
# 6.C3 — Two OOM kills that look the same from `kubectl` and were done by different machines

!!! abstract "At a glance"
    **You will learn:** a cgroup OOM kill and an `OOMKilled` container status are **not the same event**. On cgroup v2 the kubelet sets `memory.oom.group=1` on every container (since 1.28), so the kernel kills the whole container and the two line up. Turn that off with the kubelet's `singleProcessOOMKill: true` (1.32+) and the kernel kills only the fattest process in the cgroup. The pod is then marked `OOMKilled` only when that process was the container's PID 1. You produce all three cases on one pod spec and tell them apart in under a minute, from `memory.events`, `dmesg` and the container's `lastState`.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [Chaos Mesh](08-chaos-mesh-at-582mi.md) for the first kill and [the `oom_score_adj` values](07-oom-score-adj-from-the-formula.md) for the *why this victim* half. Everything runs on the worker `.131`. Keep a second shell open on it for `sudo dmesg -w`.

## Why this matters

This is [drill 6.C3](../../phases/06-kubelet-node.md#chaos), and its method is the *Who Killed My Pod?* talk the phase cites. "The pod was OOMKilled" is a claim to check, not to accept. The kernel and the kubelet are different killers, and [lab 14](14-evicted-or-oomkilled.md) builds on telling them apart.

## Setup

### 1. Create the victim

```sh
kubectl create ns oomkill
kubectl -n oomkill apply -f - <<'EOF2'
apiVersion: v1
kind: Pod
metadata: {name: victim, labels: {app: victim}}
spec:
  nodeName: pair-worker
  containers:
  - name: c
    image: registry.k8s.io/pause:3.10
    resources: {requests: {memory: 64Mi}, limits: {memory: 128Mi}}
EOF2
```

:white_check_mark: **Expect:** `victim` `Running` on `pair-worker`.

### 2. Find its cgroup and the counters that will move

Define a helper, because you will read these files several times:

```sh
victim_cg() { ssh zain@10.10.10.131 'p=$(sudo crictl ps --name c --pod $(sudo crictl pods --name victim --state ready -q) -q); \
  pid=$(sudo crictl inspect $p | jq -r .info.pid); \
  cg=/sys/fs/cgroup$(awk -F: "{print \$3}" /proc/$pid/cgroup); \
  echo "$cg"; echo "memory.max=$(cat $cg/memory.max) memory.oom.group=$(cat $cg/memory.oom.group)"; \
  echo "pod-level memory.events:"; cat $(dirname $cg)/memory.events'; }
victim_cg
```

:white_check_mark: **Expect:**

- a path ending in `kubepods-burstable.slice/kubepods-burstable-pod<uid>.slice/cri-containerd-<id>.scope`;
- `memory.max=134217728` (128Mi) and `memory.oom.group=1`;
- `oom 0` and `oom_kill 0` in the pod-level `memory.events`.

**Why:** the helper reads `memory.events` one level up, on the pod's cgroup. A killed container's own cgroup is removed with it, and the pod's counters are hierarchical, so they survive.

## Steps

### 1. Kill one: the injector, with group kill on

```sh
kubectl apply -f - <<'EOF2'
apiVersion: chaos-mesh.org/v1alpha1
kind: StressChaos
metadata: {name: oom-the-victim, namespace: oomkill}
spec:
  mode: one
  selector:
    namespaces: [oomkill]
    labelSelectors: {app: victim}
  stressors:
    memory: {workers: 1, size: 400MB}
  duration: 60s
EOF2
```

While it runs, watch `sudo dmesg -w` on the worker, and from the cluster:

```sh
victim_cg
kubectl -n oomkill get pod victim -o jsonpath='{.status.containerStatuses[0].restartCount}{"\t"}{.status.containerStatuses[0].lastState}{"\n"}'
```

:white_check_mark: **Expect:**

- `oom_kill` in the pod-level `memory.events` goes up;
- `dmesg` shows an OOM report naming the pod's cgroup and `memStress` as the chosen victim, followed by `Tasks in /kubepods.slice/… are going to be killed due to memory.oom.group set`;
- `restartCount` 1, and `lastState.terminated` with `reason: OOMKilled`, `exitCode: 137`.

**Why:** the kernel chose `memStress` (Chaos Mesh's memory stressor), the fattest task in the cgroup. Because `memory.oom.group` is 1, it then killed every task in the container, `pause` included, though `pause` used almost nothing. PID 1 died, so the runtime reported it.

Then remove the injector:

```sh
kubectl -n oomkill delete stresschaos oom-the-victim
```

### 2. Kill two: the container's own process

```sh
kubectl -n oomkill delete pod victim --now
kubectl -n oomkill apply -f - <<'EOF2'
apiVersion: v1
kind: Pod
metadata: {name: victim, labels: {app: victim}}
spec:
  nodeName: pair-worker
  containers:
  - name: c
    image: busybox:1.36
    command: ["sh","-c","tail /dev/zero"]
    resources: {requests: {memory: 64Mi}, limits: {memory: 128Mi}}
EOF2
kubectl -n oomkill get pod victim -w
```

Then the forensics, in the order the talk's method runs them:

```sh
kubectl -n oomkill get pod victim -o jsonpath='{.status.containerStatuses[0].lastState.terminated}{"\n"}' | jq
kubectl -n oomkill get events --field-selector involvedObject.name=victim
ssh zain@10.10.10.131 'sudo journalctl -u kubelet --since "-3 min" | grep -i -e oom -e killing'
ssh zain@10.10.10.131 'sudo dmesg | tail -40'
```

:white_check_mark: **Expect:**

- `lastState.terminated.reason: OOMKilled`, `exitCode: 137`;
- `restartCount` climbing, and a `BackOff` event once the restarts back off;
- in `dmesg`, the same kind of report naming the same kind of cgroup;
- no decision in the kubelet log: no ranking, no threshold, no grace period.

**Why:** with group kill on, kill one and kill two look identical from `kubectl`, even though one was an injected process and the other was the app itself. Nothing here is an eviction, and the empty kubelet log is the evidence: [when the kubelet does the killing](14-evicted-or-oomkilled.md), it says so at length first.

### 3. Turn group kill off on the worker

Back up the kubelet config, add the switch, and restart the kubelet:

```sh
ssh zain@10.10.10.131 'sudo cp /var/lib/kubelet/config.yaml /var/lib/kubelet/config.yaml.pre-6c3; \
  echo "singleProcessOOMKill: true" | sudo tee -a /var/lib/kubelet/config.yaml >/dev/null; \
  sudo systemctl restart kubelet'
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/configz" | jq '.kubeletconfig.singleProcessOOMKill'
```

:white_check_mark: **Expect:** `true`, and `pair-worker` `Ready` again within a few seconds.

**Why:** the setting is applied when a container is created, so the existing container keeps `memory.oom.group=1`. The next step recreates the pod.

### 4. Kill one again: the silent kill

```sh
kubectl -n oomkill delete pod victim --now
kubectl -n oomkill apply -f - <<'EOF2'
apiVersion: v1
kind: Pod
metadata: {name: victim, labels: {app: victim}}
spec:
  nodeName: pair-worker
  containers:
  - name: c
    image: registry.k8s.io/pause:3.10
    resources: {requests: {memory: 64Mi}, limits: {memory: 128Mi}}
EOF2
victim_cg
```

Check that `victim_cg` now prints `memory.oom.group=0`, then re-run the `StressChaos` apply from step 1, and watch the same three things.

:white_check_mark: **Expect:**

- `oom_kill` goes up, and `dmesg` names `memStress` again, with **no** `memory.oom.group` line;
- **`kubectl` shows the pod still `Running`, `restartCount` 0, and no event at all.**

**Why:** the kernel killed `memStress`, and the `pause` process sharing its cgroup never noticed. This is the drill's finding: *a container can absorb a fatal OOM kill and report nothing.* It is off by default on cgroup v2 since 1.28, and one kubelet setting brings it back. On cgroup v1 it is the only behaviour.

### 5. Read the task table

In the `dmesg` OOM report, find the task table before the kill line. It lists every task in the cgroup with its `oom_score_adj` and RSS. Map each row to the value you computed in [lab 7](07-oom-score-adj-from-the-formula.md).

:white_check_mark: **Expect:** two rows, `pause` with its Burstable adjustment and `memStress` with a large RSS. The victim is the higher badness: memory use **plus** `oom_score_adj` × (the cgroup's limit ÷ 1000).

**Why:** the class order the phase claims is a *consequence* of the constants, not a rule written anywhere in the kernel. The kernel has never heard of QoS.

### 6. Restore the kubelet config

```sh
ssh zain@10.10.10.131 'sudo mv /var/lib/kubelet/config.yaml.pre-6c3 /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet'
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/configz" | jq '.kubeletconfig.singleProcessOOMKill'
```

:white_check_mark: **Expect:** `null` (unset, so group kill is back on), and `pair-worker` `Ready`.

:warning: **Do this now.** [Lab 12](12-an-eviction-you-configured.md) backs up this file as the original. A leftover `singleProcessOOMKill` would end up in that backup.

## Takeaway

> The kernel kills processes; `OOMKilled` is what the runtime reports when one of them was PID 1. On cgroup v2 with defaults, group kill makes those the same event.

## Write down

- [ ] The comparison for kill one (group kill on), kill two and kill one (group kill off): kernel signal, cgroup counter, `kubectl` state, restart count, event, who chose the victim. [The phase's chaos table](../../phases/06-kubelet-node.md#chaos) asks for this.
- [ ] The `dmesg` task table, with the adjustments mapped to the QoS classes.
- [ ] One sentence naming the killer in each case.

## Clean up

```sh
kubectl -n oomkill delete stresschaos oom-the-victim --ignore-not-found
kubectl delete ns oomkill
ssh zain@10.10.10.131 'pgrep -a memStress'
```

The `pgrep` should print nothing: no stressor survived on the worker. Step 6 must already have restored the kubelet config. **The topology stays**, and so does Chaos Mesh.

??? info "Resource notes"
    The pressure is contained and deliberately small. `StressChaos` joins the target's existing cgroup, so 400MB of stressor is capped at the pod's own 128Mi limit and never reaches the node. `tail /dev/zero` is bounded by the same limit. **This drill cannot cause node-level pressure and is not meant to.** That is [lab 14](14-evicted-or-oomkilled.md), which is sized for it on purpose.
