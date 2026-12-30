<a id="chaos-io-errors"></a>
# Chaos drill 8.C2 — I/O errors on a fraction of calls

!!! abstract "At a glance"
    **You will learn:** partial failure is harder to diagnose than total failure. You will state exactly what the application saw and what the cluster reported, at two error rates.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [8.C1](14-chaos-slow-disk.md), with Chaos Mesh still installed and the `writer` Deployment in namespace `c1` still running.

## Why this matters

This is [drill 8.C2](../../phases/08-storage.md#chaos). A disk that fails every call is easy: something crashes, and something restarts. A disk that fails 30% of calls mostly works, retries hide much of it, and nothing in the Kubernetes API names the cause. The same FUSE injection as 8.C1 returns `EIO` instead of adding a delay.

## Steps

### 1. Inject `EIO` on every call

`errno: 5` is `EIO`:

```sh
kubectl apply -f - <<'EOF'
apiVersion: chaos-mesh.org/v1alpha1
kind: IOChaos
metadata: {name: io-errors, namespace: c1}
spec:
  action: fault
  mode: all
  selector:
    namespaces: [c1]
    labelSelectors: {app: writer}
  volumePath: /data
  path: '/data/**/*'
  errno: 5
  percent: 100
  duration: '5m'
EOF
kubectl -n c1 logs deploy/writer -f
```

:white_check_mark: **Expect:** every line now reads `FAILED`, with `Input/output error` messages from `bash` in between.

### 2. Read what reached the cluster at 100%

Wait a minute, so the liveness probe (period 10s, three failures) has had time to act:

```sh
kubectl -n c1 get events --sort-by=.lastTimestamp | tail -20
kubectl -n c1 get pods -l app=writer -o jsonpath='{.items[0].status.containerStatuses[0].restartCount}{"\n"}'
ssh zain@10.10.10.131 'sudo dmesg -T | grep -i "I/O error"'
```

:white_check_mark: **Expect:**

- `Unhealthy` events for the liveness probe, then `Killing` and a restart. The restart count goes up.
- **Nothing** in `dmesg`. The errors were invented in userspace by the FUSE layer, so the kernel never logged a block-device error.

**Why:** the liveness probe writes to `/data`, so it fails with the application. At 100% the failure is total and something restarts. Note whether the fault is still there after the restart.

### 3. Drop to 30%

Delete the object and apply it again with `percent: 30`:

```sh
kubectl -n c1 delete iochaos io-errors
# re-apply the manifest from step 1 with percent: 30
kubectl -n c1 logs deploy/writer -f
```

:white_check_mark: **Expect:** most lines `ok`, with `FAILED` lines scattered among them. Each line makes several file calls, and any one of them can fail, so the failure rate per line is higher than 30%.

### 4. Read what reached the cluster at 30%

Run the three commands from step 2 again, after a few minutes.

:white_check_mark: **Expect:**

- The application's own log is the only place that names the problem.
- The events show at most an occasional `Unhealthy` liveness probe, or a rare restart when three probes in a row fail. They say "probe failed", never "disk returned EIO".
- `dmesg` is still empty.

**Why:** **the API surface is silent about the harder of the two failures.** Total failure produces a restart, which people notice. Partial failure produces noise that looks like a flaky application.

## Takeaway

> At 100% errors, something restarts and you go looking. At 30%, the only witness is the application's own log, and nothing in Kubernetes names the disk.

## Write down

- [ ] What the application saw versus what the cluster reported, at 100% and at 30%.
- [ ] Why `dmesg` was empty both times.

## Clean up

```sh
kubectl -n c1 delete iochaos io-errors
kubectl delete ns c1
```

Leave Chaos Mesh and the cluster up for [8.C3](16-chaos-detach-failure.md).
