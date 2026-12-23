<a id="3c4-apiserver-down-controllers-up"></a>
# 3.C4 — the apiserver stops; the controllers stop acting

!!! abstract "At a glance"
    **You will learn:** with `kube-apiserver` stopped, `kube-controller-manager` and `kube-scheduler` stop acting. They lose their leader leases, exit, and the kubelet restarts them, but they can't do anything until the apiserver is back. On recovery they re-list the current state. They don't replay what they missed. You'll prove they missed something by changing the world while the apiserver is down.

    **Before you start:** [the watch and cache work](33-overflow-the-ring.md) of module 3.5. What a controller does when its watch drops is [Phase 4](../../phases/04-controllers.md)'s subject, and this drill produces the evidence Phase 4 reasons about. It runs on [`pair`](../../strands/lab-topologies.md#pair), continued. Everything happens on the control-plane node `.130` and the worker `.131`.

## Why this matters

Control planes have outages: an upgrade, a full disk, an expired cert. You need to know what keeps running and what stops when the apiserver goes away, and what happens to the work that piled up meanwhile. The answer is the strongest argument for level-triggered design. Controllers don't need a record of what they missed, because they only ever compare desired state with current state.

## Setup

### 1. Prepare the escape hatch

`kube-apiserver` is a static pod. The kubelet starts it again as soon as its manifest is back in `/etc/kubernetes/manifests`. Move the file. Don't delete it:

```sh
ssh zain@10.10.10.130 'sudo mkdir -p /root/parked'
```

:white_check_mark: **Expect:** the directory exists and is empty.

### 2. Start a workload to watch

Run a Deployment with two replicas, and a `sleep` pod pinned to `.131` that you can kill by hand:

```sh
kubectl create ns drill
kubectl -n drill create deploy web --image=nginx --replicas=2
WORKER=$(kubectl get nodes -l '!node-role.kubernetes.io/control-plane' -o jsonpath='{.items[0].metadata.name}')
kubectl -n drill run sleep --image=busybox --overrides='{"spec":{"nodeName":"'"$WORKER"'"}}' -- sleep 1d
kubectl -n drill get pods -o wide
```

:white_check_mark: **Expect:** three `Running` pods, with `sleep` on the worker.

## Steps

### 1. Record the state you expect to get back

```sh
kubectl get pods -o wide -n drill > /tmp/before.txt
kubectl get leases -n kube-system kube-controller-manager kube-scheduler \
  -o custom-columns=NAME:.metadata.name,HOLDER:.spec.holderIdentity,RENEW:.spec.renewTime
```

:white_check_mark: **Expect:** both leases held, with a `RENEW` time from the last few seconds. Note the holder identities.

### 2. Stop the apiserver, and only the apiserver

```sh
ssh zain@10.10.10.130 'sudo mv /etc/kubernetes/manifests/kube-apiserver.yaml /root/parked/'
ssh zain@10.10.10.130 'sudo crictl ps | grep -E "apiserver|controller-manager|scheduler|etcd"'
```

:white_check_mark: **Expect:** within about 30 seconds, no `kube-apiserver` container. `etcd`, `kube-controller-manager` and `kube-scheduler` are still listed.

This is the premise of the drill. Take two seconds to look at it.

### 3. Read what the survivors say

You can't use `kubectl logs`. There's no apiserver. Wait about 30 seconds, then:

```sh
ssh zain@10.10.10.130 'sudo crictl ps -a --name "kube-controller-manager|kube-scheduler"'
ssh zain@10.10.10.130 'sudo crictl logs $(sudo crictl ps -a -l -q --name kube-controller-manager) 2>&1 | tail -40'
ssh zain@10.10.10.130 'sudo crictl logs $(sudo crictl ps -a -l -q --name kube-scheduler) 2>&1 | tail -20'
```

Look for two things: the connection errors, and what happens to **leader election**.

:white_check_mark: **Expect:**

- `connection refused` errors to the apiserver, in a retry loop.
- About 10 seconds after the apiserver went, `failed to renew lease` and then `leaderelection lost`. The process exits.
- `crictl ps -a` shows an `Exited` container and a new attempt for each. The kubelet restarts them.
- The restarted controller-manager may exit again at startup and go into back-off, because it can't read its authentication config from the apiserver. The scheduler waits in its leader-election loop.

**Why:** the lease lasts 15 seconds and must be renewed within 10 (`--leader-elect-renew-deadline`). A component that can't renew stops acting and exits on purpose (`klog.FlushAndExit` in `controllermanager.go` and the scheduler's `server.go`). Two leaders acting at once would be worse than none.

### 4. Change the world while nobody is watching

On `.131`, stop the `sleep` container:

```sh
ssh zain@10.10.10.131 'sudo crictl ps --name sleep'
ssh zain@10.10.10.131 'sudo crictl stop $(sudo crictl ps -q --name sleep)'
ssh zain@10.10.10.131 'sudo crictl ps -a --name sleep'
```

Predict first: does the kubelet restart it? Does anything reschedule it? Are those the same question?

:white_check_mark: **Expect:** the kubelet starts a new `sleep` container within seconds. Nothing reschedules anything.

**Why:** the kubelet keeps running the pods it already knows about, from the pod spec it already has. It doesn't need the apiserver for that. Rescheduling a pod to another node needs the scheduler and the apiserver.

### 5. Restore, and time it

```sh
ssh zain@10.10.10.130 'sudo mv /root/parked/kube-apiserver.yaml /etc/kubernetes/manifests/'
time (until kubectl get --raw /readyz >/dev/null 2>&1; do sleep 1; done)
```

:white_check_mark: **Expect:** `/readyz` answers `ok` within about a minute.

### 6. Watch the recovery

```sh
kubectl get leases -n kube-system kube-controller-manager kube-scheduler \
  -o custom-columns=NAME:.metadata.name,HOLDER:.spec.holderIdentity,RENEW:.spec.renewTime
kubectl get events -n drill --sort-by=.lastTimestamp | tail -30
kubectl get pods -o wide -n drill
diff /tmp/before.txt <(kubectl get pods -o wide -n drill)
```

Run the lease command a few times over the first minute.

:white_check_mark: **Expect:**

- Within a minute or so, each lease has a **new** holder identity. It's the restarted process, not the one from step 1. A controller-manager in back-off can take a little longer.
- The `sleep` pod shows `RESTARTS 1`. The Deployment's pods are unchanged.
- No controller acts on the outage itself. The controllers didn't replay anything. They listed the current state and found nothing to fix.

**Why:** the old lease wasn't released, so the new process waits for it to expire (`leaseDuration`, 15 seconds) before taking it.

## Takeaway

> The control plane makes changes. It isn't what keeps things running. When it comes back, controllers look at what *is*, not at what *happened*.

That's the level-triggered payoff. An event they missed costs them nothing, as long as the *state* is still visible.

## Write down

- [ ] What was still running in step 2, and what exited in step 3, with the log line.
- [ ] The two answers from step 4.
- [ ] The recovery time from step 5.
- [ ] The lease behaviour: who held it before, who after, and how long the gap was.
- [ ] One sentence for [Phase 4](../../phases/04-controllers.md): what "level-triggered" saved here, in terms of what did *not* have to be recorded.

??? question "Check yourself"
    Why do the controller-manager and scheduler exit when they lose their lease, instead of waiting quietly?

    ??? success "Answer"
        Exiting guarantees they stop acting. A process that thought it was still leader after its lease ran out could act at the same time as a new leader. The kubelet restarts them, and they start cleanly in the leader-election loop.

## Clean up

```sh
ssh zain@10.10.10.130 'ls /root/parked; ls /etc/kubernetes/manifests'
kubectl delete ns drill
kubectl -n kube-system get pods -l tier=control-plane
kubectl get --raw /readyz
```

`/root/parked` must be empty and `kube-apiserver.yaml` back in the manifests directory. All control-plane pods must be `Running`, and `/readyz` must return `ok`.

**Keep `pair` running.** [The certificate drill](41-3c5-an-expired-component-certificate.md) is the last lab on this cluster.
