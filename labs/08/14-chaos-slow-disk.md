<a id="chaos-slow-disk"></a>
# Chaos drill 8.C1 — a slow disk under a live workload

!!! abstract "At a glance"
    **You will learn:** which layer shows a slow disk first, and how a pod can be `Running`, `Ready` and useless at the same time.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), with your driver from [the in-cluster driver](13-csi-driver-in-cluster.md) still deployed. Chaos Mesh arrives on this cluster here.

    **Keep it running:** Chaos Mesh and the `writer` workload. [8.C2](15-chaos-io-errors.md) injects into the same pod.

## Why this matters

This is [drill 8.C1](../../phases/08-storage.md#chaos). Storage failures are slow, and the first thing to notice them is usually the application, not Kubernetes. Neither `Running` nor `Ready` says anything about throughput. The fault here is not a real slow disk: [IOChaos injects a FUSE filesystem into the container's mount namespace](../../strands/chaos.md#catalogue). Step 3 shows you that mount by hand, which is worth remembering when the symptoms look too clean.

## Setup

### 1. Install Chaos Mesh

Use the same install as [P6](../../phases/06-kubelet-node.md#chaos): [the strand's minimised block](../../strands/chaos.md#install) with the version pin and memory limits. Skip this if `helm -n chaos-mesh list` already shows it.

```sh
helm repo add chaos-mesh https://charts.chaos-mesh.org && helm repo update
helm install chaos-mesh chaos-mesh/chaos-mesh -n chaos-mesh --create-namespace \
  --set controllerManager.replicaCount=1 --set dashboard.create=false --set dnsServer.create=true \
  --set chaosDaemon.runtime=containerd --set chaosDaemon.socketPath=/run/containerd/containerd.sock \
  --version 2.8.2 \
  --set controllerManager.resources.limits.memory=256Mi --set controllerManager.resources.requests.memory=192Mi \
  --set chaosDaemon.resources.limits.memory=100Mi --set chaosDaemon.resources.requests.memory=64Mi \
  --set dnsServer.resources.limits.memory=128Mi --set dnsServer.resources.requests.memory=96Mi
kubectl -n chaos-mesh get pods -o wide
```

:white_check_mark: **Expect:** the controller manager, one `chaos-daemon` and the DNS server, all `Running` and all on the worker. The control plane is tainted, so no chaos-daemon runs there. That's fine: the workload runs on the worker too.

### 2. Run a workload whose slowness you can see

The `writer` appends a line to the volume every second, `fsync`s it, and prints how long that took as `write_ms`. Its readiness probe doesn't touch the disk, like most real readiness probes. Its liveness probe does. Use your driver's StorageClass:

```sh
kubectl create ns c1
kubectl apply -f - <<'EOF'
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: data, namespace: c1}
spec:
  storageClassName: <your driver's StorageClass>
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 1Gi}}
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: writer, namespace: c1}
spec:
  replicas: 1
  selector: {matchLabels: {app: writer}}
  template:
    metadata: {labels: {app: writer}}
    spec:
      containers:
      - name: writer
        image: debian:trixie-slim
        command: ["bash", "-c"]
        args:
        - |
          while :; do
            s=$(date +%s%N)
            if date +%T >> /data/log && sync /data/log; then r=ok; else r=FAILED; fi
            e=$(date +%s%N)
            echo "$(date +%T) $r write_ms=$(( (e - s) / 1000000 ))"
            sleep 1
          done
        readinessProbe:
          exec: {command: ["true"]}
          periodSeconds: 5
        livenessProbe:
          exec: {command: ["sh", "-c", "echo ok > /data/probe"]}
          periodSeconds: 10
          timeoutSeconds: 5
          failureThreshold: 3
        resources: {requests: {memory: 16Mi}}
        volumeMounts: [{name: data, mountPath: /data}]
      volumes:
      - name: data
        persistentVolumeClaim: {claimName: data}
EOF
kubectl -n c1 rollout status deployment writer
kubectl -n c1 logs deploy/writer --tail=5
```

:white_check_mark: **Expect:** the pod `Running` and `Ready` on `pair-worker`, and log lines like `12:00:01 ok write_ms=4`. Keep `kubectl -n c1 logs deploy/writer -f` open in its own terminal. It is the application's view, and you watch it first.

## Steps

Record the wall-clock time at every step.

### 1. Open the other three views

One terminal each, so you can see which one moves first:

```sh
kubectl -n c1 get pods -w
ssh zain@10.10.10.131 'iostat -x 2'
kubectl get nodes -w
```

If `iostat` is missing on the worker, install it with `sudo apt-get install -y sysstat`.

:white_check_mark: **Expect:** a quiet baseline. The pod is `1/1 Running`, the node `Ready`, and the worker's disk is nearly idle.

### 2. Inject 500ms of latency on the volume

`volumePath` must be the volume's mount point inside the container:

```sh
kubectl apply -f - <<'EOF'
apiVersion: chaos-mesh.org/v1alpha1
kind: IOChaos
metadata: {name: slow-disk, namespace: c1}
spec:
  action: latency
  mode: all
  selector:
    namespaces: [c1]
    labelSelectors: {app: writer}
  volumePath: /data
  path: '/data/**/*'
  delay: '500ms'
  percent: 100
  duration: '5m'
EOF
kubectl -n c1 describe iochaos slow-disk | sed -n '/Status/,$p'
```

:white_check_mark: **Expect:**

- The application moves first. `write_ms` jumps from single digits to several thousand. Each line does several file operations (open, write, close, fsync), and each one waits 500ms.
- The pod stays `1/1 Running`. The node stays `Ready`.
- `iostat` shows nothing new. The disk is not slow; the delay is added in userspace, before any I/O reaches the block layer.

**Why:** the readiness probe runs `true`, which touches nothing. Neither `Running` nor `Ready` is a statement about throughput.

### 3. See the fault's mechanism by hand

```sh
kubectl -n c1 exec deploy/writer -- grep -E 'toda|chaosfs' /proc/self/mountinfo
```

:white_check_mark: **Expect:** a `fuse` mount at `/data` whose source is `toda`, and the real volume moved aside to `/__chaosfs__data__`. Every read and write on `/data` now goes through a userspace filesystem that adds the delay.

### 4. Read what the API and the node say

```sh
kubectl -n c1 describe pod -l app=writer | sed -n '/Events/,$p'
kubectl get --raw /api/v1/nodes/pair-worker/proxy/stats/summary \
  | jq '.pods[] | select(.podRef.namespace=="c1") | {cpu: .cpu.usageNanoCores, mem: .memory.workingSetBytes}'
ssh zain@10.10.10.131 'sudo dmesg -T | tail -30'
```

There is no metrics-server on this cluster, so `kubectl top` won't work. The kubelet's summary API gives the same numbers.

:white_check_mark: **Expect:**

- No new pod events, unless the liveness probe has already started failing.
- CPU near zero. A process blocked on I/O uses no CPU, so it looks idle, not busy.
- Nothing in `dmesg`. The kernel's block layer never saw a slow request.

### 5. Raise the delay until the liveness probe fails

Delete the object and apply it again with a larger `delay`, so each run starts from a clean injection. Try `1s`, then `2s`, then `3s`:

```sh
kubectl -n c1 delete iochaos slow-disk
# re-apply the manifest from step 2 with delay: '1s', then '2s', ...
kubectl -n c1 get pods -w
```

:white_check_mark: **Expect:** at some delay the pod's events show `Liveness probe failed` (`command timed out`), and after three failures in a row the container restarts. It happens when the probe's file operations, times the delay, pass its 5-second `timeoutSeconds`. Note the delay at which it happened. After the restart, check whether `write_ms` stays slow, and record what you see.

**Why:** the liveness probe is the only check here that touches the disk. Only after a restart does Kubernetes see something, and even then it says "probe timed out", not "disk is slow".

## Takeaway

> A pod can be `Running` and `Ready` while its application waits seconds for every write. Kubernetes only notices if a probe does the same I/O the application does.

## Write down

- [ ] The order the layers reacted in (application, pod readiness, node, API), with how long each lagged.
- [ ] The delay at which the liveness probe failed, and how many file operations the probe makes.
- [ ] One sentence on what you would add to a readiness probe to catch this.

## Clean up

```sh
kubectl -n c1 delete iochaos slow-disk
```

Delete only the `IOChaos` object. Leave the `writer` workload, Chaos Mesh and the cluster up for [8.C2](15-chaos-io-errors.md).

??? info "Resource notes"
    Chaos Mesh costs about 582Mi, and all of it lands on the 2048MB worker, because the control plane is tainted. The `writer` pod adds a few MB.
