<a id="the-stack-that-must-not-be-evicted"></a>
# Install the metrics stack on the node it is not measuring

!!! abstract "At a glance"
    **You will build:** `kube-prometheus-stack` running on `pair` inside a measured budget, **pinned to the control plane**. It scrapes the worker's kubelet, cAdvisor and node-exporter, and a Grafana dashboard shows node memory, container memory and pod restarts on one screen.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, back on its default kubelet configuration. You need [the cgroup files you read by hand](15-the-cgroup-tree-under-one-pod.md).

    **Keep it running:** the stack is the instrument for labs 26 to 28, and goes with the topology at [the capstone](29-the-capstone-trace.md).

## Why this matters

Every number on the dashboard is one of the cgroup and `/proc` files you already read, scraped on a timer. [The phase's ecosystem note](../../phases/06-kubelet-node.md#ecosystem) makes that the required internals claim, not an aside. The next three labs drive the worker into pressure on purpose, so the recorder must live on the other node.

## Setup

### 1. Add the chart repository

```sh
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update
```

:white_check_mark: **Expect:** `prometheus-community` listed in `helm repo list`.

## Steps

### 1. Install it minimised, and pinned

Every setting below is a cost cut, the pin, or an endpoint a later lab reads:

```sh
cat > /tmp/kps-values.yaml <<'EOF2'
alertmanager:
  enabled: false
prometheusOperator:
  resources: {limits: {memory: 128Mi}, requests: {memory: 96Mi}}
  nodeSelector: {node-role.kubernetes.io/control-plane: ""}
  tolerations: [{operator: Exists}]
  admissionWebhooks: {enabled: false}
prometheus:
  prometheusSpec:
    retention: 2h
    scrapeInterval: 30s
    evaluationInterval: 30s
    replicas: 1
    resources: {limits: {memory: 512Mi}, requests: {memory: 384Mi}}
    nodeSelector: {node-role.kubernetes.io/control-plane: ""}
    tolerations: [{operator: Exists}]
    storageSpec: null
grafana:
  resources: {limits: {memory: 128Mi}, requests: {memory: 96Mi}}
  nodeSelector: {node-role.kubernetes.io/control-plane: ""}
  tolerations: [{operator: Exists}]
  persistence: {enabled: false}
  defaultDashboardsTimezone: browser
kube-state-metrics:
  resources: {limits: {memory: 64Mi}, requests: {memory: 48Mi}}
  nodeSelector: {node-role.kubernetes.io/control-plane: ""}
  tolerations: [{operator: Exists}]
prometheus-node-exporter:
  resources: {limits: {memory: 32Mi}, requests: {memory: 24Mi}}
kubelet:
  serviceMonitor:
    resource: true
    resourcePath: /metrics/resource
EOF2
helm install kps prometheus-community/kube-prometheus-stack \
  -n monitoring --create-namespace -f /tmp/kps-values.yaml
kubectl -n monitoring get pods -o wide
```

:white_check_mark: **Expect:** every pod `Running` within a couple of minutes.

**Why the `kubelet` block:** it adds the kubelet's `/metrics/resource` endpoint, which carries `node_memory_working_set_bytes`, the kubelet's own memory number. [Lab 26](26-the-metric-is-the-file.md) needs it. The chart's default path for it, `/metrics/resource/v1alpha1`, doesn't exist on a current kubelet. The chart also drops every cAdvisor series without a `pod` label, including the root cgroup, so this endpoint is the way to get the node-level number into Prometheus.

### 2. Confirm the pin took

This is the whole point of the lab, and it's one command:

```sh
kubectl -n monitoring get pods -o custom-columns=NAME:.metadata.name,NODE:.spec.nodeName
```

:white_check_mark: **Expect:** everything on `pair-cp`, except the two node-exporters, one per node.

### 3. Check the scrape targets are actually up

A green install doesn't mean green scrapes:

```sh
kubectl -n monitoring port-forward svc/kps-kube-prometheus-stack-prometheus 9090:9090 &
curl -s localhost:9090/api/v1/targets | jq -r '.data.activeTargets[] | "\(.health)\t\(.labels.job)\t\(.labels.metrics_path // "")"' | sort | uniq -c
```

:white_check_mark: **Expect:**

- `up` for everything not named below, including `apiserver`, `kube-state-metrics` and `node-exporter` (one per node).
- One `kubelet` job with four `metrics_path` values per node: `/metrics`, `/metrics/cadvisor`, `/metrics/probes` and `/metrics/resource`. Lab 26 needs the cAdvisor and resource ones.
- `down` for `kube-controller-manager`, `kube-scheduler`, `kube-etcd` and `kube-proxy`. On kubeadm these serve metrics on `127.0.0.1` only, so Prometheus can't reach them. That's expected, and nothing in this phase reads them.

**Why a target is informative when it's down:** Prometheus pulls. When a node dies its series simply stop, and only Prometheus's own `up` series records the failed scrapes. That's why a node lost as in [drill 6.C1](23-6c1-the-node-vanishes.md) shows on a graph as a gap, not a spike. Confirm it now while you still have both nodes.

### 4. Measure what it cost

Use the same method as for [Chaos Mesh](08-chaos-mesh-at-582mi.md):

```sh
for n in pair-cp pair-worker; do
  kubectl get --raw "/api/v1/nodes/$n/proxy/metrics/cadvisor" \
    | grep '^container_memory_working_set_bytes{' | grep 'namespace="monitoring"'
done
```

:white_check_mark: **Expect:** a total in the region of 850–900Mi, almost all of it on `pair-cp`. Run the same loop with `namespace="chaos-mesh"` for comparison: that one is on `pair-worker`.

### 5. Build one dashboard

Make three panels: node memory available, `container_memory_working_set_bytes` for the pods on the worker, and `kube_pod_container_status_restarts_total`. Get Grafana's password with:

```sh
kubectl -n monitoring get secret kps-grafana -o jsonpath='{.data.admin-password}' | base64 -d
```

:white_check_mark: **Expect:** three panels with live data for `pair-worker`.

## Takeaway

> The recorder lives on the node you aren't breaking, or it gets evicted along with the evidence.

## Write down

- [ ] The measured footprint per component, against the budget.
- [ ] The target list, and why four targets are down.
- [ ] The dashboard's three queries.

## Clean up

Nothing yet. Stop the port-forward when you're done with it (`kill %1`). The stack stays for the next three labs. **The topology stays.**

??? info "Resource notes"
    **This is the phase's real ceiling risk, and two choices handle it, not more RAM.**

    `pair` is 5.0GB and `forge` is 1536MB, so the guests total 6.5GB against [the 9.5GB ceiling](../../strands/lab-topologies.md#ceiling). The pressure is *inside* the guests. The control-plane guest's 3072MB now holds the control plane and roughly 850Mi of monitoring. Chaos Mesh isn't there: none of its pods tolerate the control-plane taint, so its controller, DNS server and daemon (about 326Mi of requests) all sit on the worker. It fits because of two choices:

    1. **Metrics only. No logs, no traces.** [The lab-fit review flagged metrics + logs + traces co-resident as a candidate that does not fit](../../strands/lab-topologies.md#ceiling), and on these numbers it doesn't. Loki with its ingester and Tempo with its distributor add roughly 700–900Mi more. That's the control-plane guest's remaining headroom spent twice over. **The smallest change is not to install them.** Every question in this phase can be answered from metrics, and `journalctl` is one `ssh` away. A phase that really needs traces can install one signal at a time and tear it down between. That's P9's problem.
    2. **The stack is pinned away from the node it measures.** On the worker it would be a Burstable workload on a node you're about to drive into eviction. It would be ranked, evicted, and take the recording of its own eviction with it. Pinned to the control plane, it leaves the worker's 2048MB to the workloads under test (and Chaos Mesh, which stays under its requests and so ranks behind them) and survives the event it records. **That's the difference between a time series of the eviction and a gap where it was.**

    If the control-plane guest does come under pressure, cut in this order: Grafana off between labs (query Prometheus directly), then retention to 1h, then scrape interval to 60s. Raising the guest is the last resort. It would put `pair` over 5.0GB and change every footprint statement in the phase.
