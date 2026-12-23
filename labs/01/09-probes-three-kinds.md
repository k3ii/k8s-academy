<a id="probes-three-kinds"></a>
# Three probes, three different consequences

!!! abstract "At a glance"
    **You will learn:** how to make one container fail each probe type in turn, and the distinct consequence of each: the container is restarted, the pod is removed from service, or the container is killed before it ever counts as started. Only one of the three failures leaves `STATUS` at `Running` and `RESTARTS` at `0`, and that's the one people miss.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up, with `deploy/web` from [lab 8](08-rolling-update-predictions.md).

    **Keep it running:** [lab 15](15-endpointslice-drains.md) uses this readiness switch.

## Why this matters

The three probes look alike in YAML, but each failure does something different. The one that surprises people is readiness: a pod that is `Running`, has never restarted, and serves nothing. The startup probe exists to protect slow-booting apps from the liveness probe. Without it, a slow app with only a liveness probe restart-loops forever.

## Steps

### 1. Deploy a container with three switchable endpoints

Serve three endpoints, each backed by a file you can toggle. Two shapes work:

- a `busybox httpd` over a directory, or
- an `nginx` whose `/ready` is a file you `rm` with `kubectl exec`.

Put the files on an `emptyDir` volume. A file in the container's own filesystem comes back when the container restarts, and that would end step 4 after one restart.

The point is control: *you* decide when each probe fails, from outside the container.

### 2. Wire each probe to its own endpoint

Give them different timings, so you can tell them apart in the events:

```yaml
startupProbe:   {httpGet: {path: /started, port: 8080}, failureThreshold: 30, periodSeconds: 2}
livenessProbe:  {httpGet: {path: /healthz,  port: 8080}, periodSeconds: 5,  failureThreshold: 3}
readinessProbe: {httpGet: {path: /ready,    port: 8080}, periodSeconds: 2,  failureThreshold: 2}
```

Keep three watchers open while you work:

```sh
kubectl get pods -w
kubectl get endpointslices -w
kubectl describe pod <name> | tail -20        # the Events block is the probe transcript
```

:white_check_mark: **Expect:** the pod reaches `1/1` and appears in the EndpointSlice.

### 3. Fail readiness only

First predict what changes in `kubectl get pods`, what changes in `kubectl get endpointslices`, and whether `RESTARTS` moves. Then remove `/ready`.

:white_check_mark: **Expect:** the pod shows `READY 0/1` but stays `Running`. It's gone from the EndpointSlice. `RESTARTS` doesn't change.

### 4. Fail liveness only

Restore `/ready`. Predict again, then remove `/healthz`. Keep watching for two minutes and count the restarts.

:white_check_mark: **Expect:** `RESTARTS` climbs. The gap between restarts grows, doubling each time up to a cap (five minutes by default; newer Kubernetes releases may shorten the backoff). The pod cycles through `Ready` between restarts.

### 5. Fail startup from the beginning

Predict again. Then deploy a fresh pod whose `/started` never appears.

:white_check_mark: **Expect:** the container is killed after `failureThreshold × periodSeconds`, about 60 seconds here, and restarted. `RESTARTS` climbs, the pod never reaches `1/1`, and **liveness never runs at all**.

**Why:** this is the reason the third probe exists. Until startup succeeds, liveness is held off.

### 6. Fail liveness and readiness together

Predict which of the two you can still observe.

:white_check_mark: **Expect:** one of them stops mattering.

## Takeaway

> Readiness failure gives you a pod that is `Running`, has never restarted, and serves nothing.

## Write down

- [ ] The three-row consequence table.
- [ ] One sentence on why a slow-starting app with a liveness probe and no startup probe can never start.

## Clean up

Restore every endpoint you toggled, and check that the pod is `1/1`. Keep the Deployment: [the EndpointSlice drain](15-endpointslice-drains.md) uses this readiness switch. **Keep the topology up.**
