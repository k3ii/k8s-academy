<a id="cpu-max-and-the-throttle-counter"></a>
# A CPU limit is a quota per period, and the counter that proves you set it too low

!!! abstract "At a glance"
    **You will learn:** `limits.cpu` becomes two integers in one file. A container that wants more CPU than its quota isn't slowed smoothly. It's stopped for the rest of each period. The counter that records this is per container, free to read, and almost never looked at.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, on the worker `.131`, which has 2 cores. You need [the cgroup tree](15-the-cgroup-tree-under-one-pod.md) for the path, and the `cgroups` namespace still up.

## Why this matters

When a service is slow and its CPU graph sits comfortably below its limit, the graph is hiding the stops. The throttle counter is the honest measure. [Lab 16](16-throttled-instead-of-killed.md) showed memory enforced by killing; this lab shows CPU enforced by waiting.

## Steps

### 1. Predict the two integers, then start the burner

For a container with `limits.cpu: 100m`, what appears in `cpu.max`? Write down both values and the unit of each before looking.

```sh
kubectl -n cgroups apply -f - <<'EOF2'
apiVersion: v1
kind: Pod
metadata: {name: burner}
spec:
  nodeName: pair-worker
  containers:
  - name: c
    image: busybox:1.36
    command: ["sh","-c","while :; do :; done"]
    resources: {requests: {cpu: 100m}, limits: {cpu: 100m}}
EOF2
```

:white_check_mark: **Expect:** your prediction written down, and `burner` `Running`. It sets no memory, so it's Burstable and its cgroup is under `kubepods-burstable.slice`.

### 2. Read `cpu.max` and watch the throttle counter

```sh
ssh zain@10.10.10.131 'CG=<the burner pod cgroup path>; \
  cat $CG/cpu.max; \
  for i in 1 2 3 4 5 6; do cat $CG/cpu.stat | tr "\n" " "; echo; sleep 5; done'
```

Compute `nr_throttled / nr_periods` between two samples.

:white_check_mark: **Expect:**

- `cpu.max` is `10000 100000`: a 10000µs quota in every 100000µs period.
- `nr_throttled` rising almost as fast as `nr_periods`, so the ratio is close to 1.
- `throttled_usec` growing by about 0.9s for every second of wall clock.

**Why:** the loop uses its 10ms in the first 10ms of each 100ms period, then waits out the other 90ms.

### 3. Compare with what the cluster reports

```sh
kubectl get --raw "/api/v1/nodes/pair-worker/proxy/metrics/cadvisor" \
  | grep -e 'container_cpu_cfs_throttled_periods_total{.*pod="burner"' \
         -e 'container_cpu_cfs_periods_total{.*pod="burner"'
```

:white_check_mark: **Expect:** the same two counters, as Prometheus metrics. Meanwhile `container_cpu_usage_seconds_total` for `burner` shows a well-behaved 0.1 core.

**Why:** both numbers are true. **The usage graph is the one everyone looks at. The throttle counter is the one that answers the question.**

### 4. Raise the limit to `1` and measure again

Change only the limit, in place. The cgroup path stays the same:

```sh
kubectl -n cgroups patch pod burner --subresource resize \
  -p '{"spec":{"containers":[{"name":"c","resources":{"limits":{"cpu":"1"}}}]}}'
```

Then repeat step 2.

:white_check_mark: **Expect:**

- `cpu.max` is `100000 100000`. Only the quota moved; the period is the same.
- `nr_throttled` almost stops rising. The loop is single-threaded and now fits inside its quota on this 2-core node.

**Why:** the period never changes, and that's why a multi-threaded process with a small limit throttles far harder than the arithmetic suggests. Several threads spend the same quota in a fraction of the period, then all wait together.

## Takeaway

> A CPU limit is enforced by waiting and a memory limit by killing. The throttle ratio, not the usage graph, tells you whether the CPU limit hurts.

## Write down

- [ ] The predicted and actual `cpu.max` at both limits.
- [ ] The two throttle ratios.
- [ ] One sentence contrasting a CPU limit with a memory limit, and which one is safe to set aggressively.

## Clean up

```sh
kubectl delete ns cgroups
```

**The topology stays.**

??? info "Resource notes"
    A busy loop on a 2-core worker for about a minute. It's limited, so it can't starve the kubelet, but don't leave it running. An unlimited version of this pod is an effective way to make the node miss its heartbeats, which is [lab 21's](21-two-heartbeats-two-frequencies.md) subject, and it should arrive there deliberately.
