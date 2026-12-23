<a id="the-multi-service-app"></a>
# The capstone chart: three services, one helm install, reachable in a browser

!!! abstract "At a glance"
    **You will build:** a frontend, a backend and a datastore, deployed by one `helm install`, exposed through MetalLB, and open in a browser on the Mac. This is [the capstone's first half](../../phases/01-operate-shallow.md#capstone) and [a gate condition](../../phases/01-operate-shallow.md#gate).

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, with MetalLB and ingress-nginx from [lab 14](14-four-ways-to-expose.md) still installed. You grow `build/01-chart/` from [lab 19](19-author-a-helm-chart.md). Don't start a new chart. This is a new release, `app`; release `t` was uninstalled at the end of [lab 21](21-helm-does-not-reconcile.md).

    **Keep it running:** [the incident note](24-the-incident-note.md) is written next, while the cluster is still up.

## Why this matters

Three tiers that really talk to each other can fail in ways a single pod can't. A DNS failure or a selector typo shows up as a broken page, not as a healthy-looking cluster. `--wait` is the honest test here, and startup ordering is what usually fails it. Finding that out with three pods and a browser is much cheaper than finding it later.

## Build

The chart must gain six things. Anything real enough to fail will do. A static frontend that calls a small API, which calls Redis or Postgres, is plenty.

### 1. Three workloads that talk to each other

The frontend reaches the backend by Service name. The backend reaches the datastore by Service name.

:white_check_mark: **Expect:** a DNS failure or selector typo would show as a broken page.

### 2. A ServiceAccount for each workload

Set `automountServiceAccountToken: false` unless the workload needs the API. None of these three does. Add a comment that says why the default is the wrong default here.

:white_check_mark: **Expect:** three ServiceAccounts, none with a mounted token.

### 3. Probes on all three workloads

The datastore's readiness probe must test the datastore itself, not that a port is open.

:white_check_mark: **Expect:** each workload has a probe that tests what it serves.

### 4. Requests and limits on all three workloads

Choose values against the [worker's remaining headroom](../../strands/lab-topologies.md#pair). Don't copy them from a blog. Sum them before you apply, and check the sum against what MetalLB, ingress-nginx and the CNI already use.

:white_check_mark: **Expect:** your requested total fits inside the worker's allocatable capacity.

### 5. The datastore as the subchart dependency

This makes requirement 3 of [lab 19](19-author-a-helm-chart.md) load-bearing, not a demo.

:white_check_mark: **Expect:** the datastore is rendered from the subchart.

### 6. One host-based Ingress, to the frontend only

The backend and the datastore must have no route in from outside the cluster. You verify that below, rather than assume it.

:white_check_mark: **Expect:** one Ingress, one host rule, one backend: the frontend.

## Steps

### 1. Install with one command

```sh
helm install app build/01-chart --wait --timeout 5m
kubectl get pods,svc,ingress
kubectl get svc -n ingress-nginx        # the VIP
```

:white_check_mark: **Expect:** `--wait` returns and does not time out.

:warning: **If every pod is `Ready` but the frontend shows an error page,** it's an ordering problem. The backend's readiness probe passed before the datastore accepted connections. Kubernetes does not provide startup ordering. The fix is a readiness probe that tests the dependency, not an init container that waits.

### 2. Open it in a browser on the Mac

Use [the browser forward](../../strands/lab-topologies.md#access), pointed at the VIP.

:white_check_mark: **Expect:** the page loads and shows data that came through all three tiers.

### 3. Verify the negative case

- From the Mac, try to reach the datastore's Service: its ClusterIP, and any node IP. `kubectl get svc` shows it as `ClusterIP`, with no NodePort and no external IP.
- Try to reach it through the Ingress VIP, with a crafted `Host` header.
- From a pod in another namespace, try the datastore's Service by its full DNS name.

:white_check_mark: **Expect:**

- From the Mac, nothing connects. A ClusterIP is not routable off the cluster.
- Through the VIP, ingress-nginx answers `404` for any host but the frontend's.
- From the other namespace, the connection **succeeds**.

**Why:** a ClusterIP Service is closed to the outside world, but open to every pod in the cluster. Only a NetworkPolicy closes it inside, and Flannel doesn't enforce NetworkPolicy. On `pair`, the API server accepts a policy and nothing applies it, so a policy you add here changes nothing. A CNI that enforces policy comes in a later phase.

## Gate

Five conditions must hold:

- One command installs the application.
- `--wait` returns and does not time out.
- The page loads in a real browser on the Mac and shows data from all three tiers.
- The datastore is unreachable from outside the cluster.
- `helm uninstall` removes everything. You prove this at the end of [the incident note](24-the-incident-note.md), just before the cluster goes, with `kubectl get all -l app.kubernetes.io/instance=app`.

## Takeaway

> Every pod `Ready` doesn't mean the app works. Kubernetes doesn't order startup, so a readiness probe has to test the dependency.

## Write down

- [ ] The resource arithmetic from build step 4: requested values against the node's allocatable capacity.
- [ ] A screenshot, or the rendered output, of the page.
- [ ] One sentence on the startup-ordering failure, and how you fixed it.

## Clean up

Leave the release installed and the cluster up. [The incident note](24-the-incident-note.md) is written next, and it ends the phase's cluster.

??? info "Resource notes"
    Three application pods plus a datastore, on top of MetalLB, ingress-nginx and Flannel, is the peak of the phase. That peak lands on the 2048MB worker of `pair`. If the datastore is Postgres rather than Redis, check `kubectl top nodes` before you add replicas. The smallest change that buys room is to scale `deploy/web` and the leftovers from earlier exercises to zero. You should have done that at each teardown anyway.
