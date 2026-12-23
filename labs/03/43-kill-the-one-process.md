<a id="kill-the-one-process"></a>
# Kill one process, lose four components

!!! abstract "At a glance"
    **You will learn:** stopping the k0s supervisor stops the whole control plane at once. Killing one of its children doesn't: the supervisor restarts it. On the hand-wired cluster you could stop exactly one component and name what stopped with it. Same fault, two architectures, two blast radii.

    **Before you start:** [the k0s install](42-k0s-in-one-binary.md), and [the apiserver-down drill](40-3c4-apiserver-down-controllers-up.md). That drill is the kubeadm half of this comparison. It ran on a cluster that no longer exists, so you need what you wrote down there. This lab runs on [`k0s-light`](../../strands/lab-topologies.md#k0s-light), continued.

## Why this matters

Every distribution makes a choice about what supervises the control plane. That choice decides what a single crash takes down, and how it comes back. On kubeadm the kubelet restarts static pods. On k0s one Go process restarts its children, and systemd restarts that process. You'll test each layer by killing it, and see what the running workload notices. The answer is: nothing.

## Steps

### 1. Set up a baseline

```sh
sudo k0s kubectl create deploy web --image=nginx --replicas=2
sudo k0s kubectl rollout status deploy web
```

In a second terminal, keep a log open for the whole lab:

```sh
sudo journalctl -u k0scontroller -f
```

:white_check_mark: **Expect:** two `web` pods `Running`, and a live k0s log.

### 2. Kill a child

The prediction is less obvious than it looks:

```sh
ps -ef --forest | grep -E '[k]ube-scheduler|[k]ube-controller-manager'
sudo kill $(pgrep -x kube-scheduler)
sleep 1; pgrep -x kube-scheduler || echo "no scheduler"
sleep 6; pgrep -x kube-scheduler
```

Time how long until a scheduler runs again. Then do the same to `kube-apiserver`:

```sh
sudo kill $(pgrep -x kube-apiserver)
time (until sudo k0s kubectl get --raw /readyz >/dev/null 2>&1; do sleep 1; done)
```

:white_check_mark: **Expect:**

- `no scheduler`, then a new scheduler PID about 5 seconds later.
- The k0s log says `respawning in 5s`.
- `kube-apiserver` comes back the same way. It's ready a few seconds after it's restarted.

**Why:** this is the supervisor from [lab 42](42-k0s-in-one-binary.md), step 5. A fixed 5-second respawn, no backoff. It's the same job the kubelet does for static pods on kubeadm, done by different software.

### 3. Stop the supervisor gracefully

```sh
sudo systemctl stop k0scontroller
pgrep -l -x 'k0s|kine|kube-apiserver|kube-scheduler|kube-controller|kubelet|containerd'
sudo k0s kubectl get nodes        # predict first
```

:white_check_mark: **Expect:** no `k0s`, `kine`, `kube-*`, `kubelet` or `containerd` processes are left. (`pgrep` prints nothing.) The `containerd-shim` processes are still there, and that matters in the next step. `get nodes` fails with `connection refused`.

**Why:** the unit uses `KillMode=process`, so systemd sends `SIGTERM` to `k0s` only. `k0s` then stops each of its children in turn.

### 4. Check whether the workload survived

With the control plane still stopped:

```sh
ps -ef | grep '[n]ginx: master'
sudo k0s kubectl scale deploy web --replicas=3
```

:white_check_mark: **Expect:** two `nginx: master` processes are still running. The `scale` fails, because there is no apiserver.

**Why:** each container runs under its own `containerd-shim`. The shim doesn't need containerd, the kubelet or the apiserver to keep the container alive. `crictl` isn't installed on this guest, and containerd is stopped anyway, so `ps` is the way to see them.

### 5. Kill the supervisor ungracefully

Start k0s again and wait until it's healthy. Then kill the supervisor with `SIGKILL`, so it can't clean up:

```sh
sudo systemctl start k0scontroller
until sudo k0s kubectl get --raw /readyz >/dev/null 2>&1; do sleep 2; done
sudo kill -9 $(systemctl show -p MainPID --value k0scontroller)
pgrep -l -x 'k0s|kine|kube-apiserver|kube-scheduler|kube-controller'
```

Do the children survive their parent? Check `ps` rather than assuming.

:white_check_mark: **Expect:**

- The children are **still running**, now orphaned.
- About 10 seconds later, systemd starts a new `k0s`. The log shows it finding the old processes from their PID files, stopping them, and starting new ones.

**Why:** k0s starts each child in its own process group (`Setpgid` in `internal/supervisor/detachattr_linux.go`). Nothing tells the kernel to kill them with the parent. The unit has `Restart=always` and `RestartSec=10`. On start, the supervisor cleans up any leftover k0s-managed process named in its PID file.

### 6. Time full recovery

```sh
time (until sudo k0s status >/dev/null 2>&1 && sudo k0s kubectl get nodes | grep -q ' Ready'; do sleep 2; done)
sudo k0s kubectl get pods -o wide
```

:white_check_mark: **Expect:** the node is `Ready` within a minute or so. The `web` pods show the same names and ages as before. They were never restarted.

### 7. Write the comparison

Three rows, from three different clusters. Two come from your notes:

| Cluster | Smallest thing you can stop | What stops with it | What keeps working |
|---|---|---|---|
| Hand-wired ([3.0](01-hand-wire-the-control-plane.md), [3.1](05-hand-start-an-apiserver.md)) | | | |
| kubeadm ([3.C4](40-3c4-apiserver-down-controllers-up.md)) | | | |
| k0s (here) | | | |

:white_check_mark: **Expect:** "what keeps working" says *running containers* in all three rows.

## Takeaway

> The control plane is what makes changes, not what keeps things running.

That's the same finding as [step 4 of the apiserver drill](40-3c4-apiserver-down-controllers-up.md), reached from a different direction. It's the most durable thing in the module.

## Write down

- [ ] The comparison table from step 7.
- [ ] The child-restart interval, and where it's set in the source.
- [ ] The `kill -9` result: did the children survive, and who cleaned them up?
- [ ] The full recovery time.

??? question "Check yourself"
    On kubeadm, what plays the role of the k0s supervisor, and what plays the role of systemd?

    ??? success "Answer"
        The kubelet restarts the control-plane static pods, like the supervisor restarts its children. systemd restarts the kubelet itself, like it restarts `k0s`.

## Clean up

```sh
sudo k0s kubectl delete deploy web
sudo k0s status
```

The control plane must be healthy.

**Keep `k0s-light` running.** [The three-control-planes write-up](44-three-control-planes.md) is the last lab that uses it.
