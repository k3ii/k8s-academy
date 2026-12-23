<a id="3c3-starve-an-apf-priority-level"></a>
# 3.C3 — one client, one priority level, everyone in it queued

!!! abstract "At a glance"
    **You will learn:** one client sending valid, authorized, reasonable-looking requests can fill a priority level's queues. Other clients in that level then wait or get `429`. Requests in other levels are not affected. You'll name the two settings that decide how far the damage spreads.

    **Before you start:** [the FlowSchema lab](38-which-flowschema-caught-the-request.md), where you learned to read the APF headers. The talk in [the phase's reading list](../../phases/03-api-machinery.md#m3-5) shows the same failure in production. This drill runs on [`pair`](../../strands/lab-topologies.md#pair), continued.

## Why this matters

A runaway controller or script doesn't need to be malicious to hurt a cluster. It only needs to share a priority level with something important. When that happens, the symptom is "the apiserver is slow for some clients and fine for others". You'll cause that on purpose, in a priority level you built for the drill, and then fix it with the right setting.

## Setup

### 1. Write down the escape hatch

Open a second SSH session to `.130` **now** and leave it open. Node access doesn't go through APF. Check both of these work in it:

```sh
sudo crictl ps --name kube-apiserver
sudo kubectl --kubeconfig /etc/kubernetes/super-admin.conf get --raw /readyz
```

:white_check_mark: **Expect:** a running `kube-apiserver` container and `ok`.

**Why:** on kubeadm 1.29 and later, your `admin.conf` user is in `kubeadm:cluster-admins`, which is **not** exempt from APF. `super-admin.conf` is in `system:masters`, which is. If you ever lock yourself out, use it. As a last resort, add `--enable-priority-and-fairness=false` to `/etc/kubernetes/manifests/kube-apiserver.yaml`.

### 2. Build a small priority level for the drill

The built-in levels are too big to starve on a lab cluster. `workload-low` gets about 245 of the apiserver's 600 seats. Build a small one, with no lending or borrowing, and a FlowSchema that sends two ServiceAccounts to it:

```sh
kubectl create ns load
kubectl -n load create sa noisy
kubectl -n load create sa quiet
kubectl -n load create role cm-reader --verb=get,list --resource=configmaps
kubectl -n load create rolebinding cm-reader --role=cm-reader \
  --serviceaccount=load:noisy --serviceaccount=load:quiet
cat <<'EOF' | kubectl apply -f -
apiVersion: flowcontrol.apiserver.k8s.io/v1
kind: PriorityLevelConfiguration
metadata: {name: drill}
spec:
  type: Limited
  limited:
    nominalConcurrencyShares: 5
    lendablePercent: 0
    borrowingLimitPercent: 0
    limitResponse:
      type: Queue
      queuing: {queues: 16, handSize: 4, queueLengthLimit: 10}
---
apiVersion: flowcontrol.apiserver.k8s.io/v1
kind: FlowSchema
metadata: {name: drill}
spec:
  matchingPrecedence: 1000
  priorityLevelConfiguration: {name: drill}
  rules:
  - subjects:
    - kind: ServiceAccount
      serviceAccount: {name: noisy, namespace: load}
    - kind: ServiceAccount
      serviceAccount: {name: quiet, namespace: load}
    resourceRules:
    - verbs: ["*"]
      apiGroups: ["*"]
      resources: ["*"]
      namespaces: ["*"]
EOF
```

The FlowSchema has **no** `distinguisherMethod`. Every matching request lands in the same flow.

:white_check_mark: **Expect:** `kubectl get --raw /metrics | grep 'apiserver_flowcontrol_nominal_limit_seats{priority_level="drill"}'` shows about 12 seats.

## Steps

### 1. Confirm both clients land in `drill`

You send requests as each ServiceAccount by impersonating it. APF classifies the impersonated identity, as you saw in [lab 38](38-which-flowschema-caught-the-request.md):

```sh
NOISY="--as=system:serviceaccount:load:noisy"
QUIET="--as=system:serviceaccount:load:quiet"
kubectl get cm -n load $NOISY -v=8 2>&1 | grep -i 'X-Kubernetes-PF'
kubectl get cm -n load $QUIET -v=8 2>&1 | grep -i 'X-Kubernetes-PF'
```

:white_check_mark: **Expect:** both show the UID of the `drill` FlowSchema (`kubectl get flowschema drill -o jsonpath='{.metadata.uid}'`).

### 2. Create 500 ConfigMaps

A list of 500 objects costs several seats, so each request holds the level for longer:

```sh
for i in $(seq 1 500); do kubectl -n load create cm c$i --from-literal=k=v >/dev/null; done
```

:white_check_mark: **Expect:** `kubectl -n load get cm --no-headers | wc -l` prints `501`.

### 3. Flood as `noisy`

Run many expensive lists in parallel. Each one on its own is a legitimate request:

```sh
for i in $(seq 1 60); do
  ( while :; do kubectl $NOISY get cm -n load >/dev/null 2>&1; done ) &
done
```

:white_check_mark: **Expect:** `kubectl get --raw /metrics | grep 'apiserver_flowcontrol_current_inqueue_requests{.*priority_level="drill"'` is above zero.

### 4. Measure `quiet`, and a request in another level

With the flood running:

```sh
time kubectl $QUIET get cm -n load -v=8 2>&1 | grep -iE 'status|Retry-After|X-Kubernetes-PF|too many'
time kubectl get nodes
```

:white_check_mark: **Expect:**

- `quiet` takes seconds. In the `-v=8` output you see `429 Too Many Requests`, a `Retry-After` header and the body `Too many requests, please try again later.`
- Your own `kubectl get nodes` is as fast as usual.

**Why:** `quiet` shares one flow, and so one queue, with `noisy`. Your admin is in `global-default`, a different level. The boundary is the priority level, and it holds.

:warning: **If `quiet` succeeds but slowly**, client-go retried the `429`s for you. It honours `Retry-After` and retries up to 10 times. The `429`s are still visible at `-v=8`.

### 5. Change one setting at a time

Stop the flood (`jobs -p | xargs kill`). Give the FlowSchema a distinguisher, then repeat steps 3 and 4:

```sh
kubectl patch flowschema drill --type=merge -p '{"spec":{"distinguisherMethod":{"type":"ByUser"}}}'
```

Stop the flood again. Now raise the level's shares, then repeat steps 3 and 4 once more:

```sh
kubectl patch prioritylevelconfiguration drill --type=merge -p '{"spec":{"limited":{"nominalConcurrencyShares":50}}}'
```

:white_check_mark: **Expect:** three timings for `quiet`: baseline, with `ByUser`, and with `ByUser` plus more shares.

- With `ByUser`, `quiet`'s time drops sharply even while `noisy` keeps flooding. Shuffle sharding puts them in different queues, and fair queuing serves `quiet`'s queue in turn.
- Raising the shares makes **both** clients faster. It doesn't protect one from the other.

### 6. Kill every background job

```sh
jobs -p | xargs -r kill
jobs
```

:white_check_mark: **Expect:** `jobs` prints nothing.

**Why:** a forgotten flood loop spoils every measurement in [the next drill](40-3c4-apiserver-down-controllers-up.md).

## Takeaway

> The distinguisher decides fairness. Concurrency shares decide capacity. Getting those the wrong way round is the outage.

Watch `apiserver_flowcontrol_current_inqueue_requests` per priority level, not in total. The whole diagnosis is which label value is moving.

## Write down

- [ ] The three timings from step 5.
- [ ] The two settings and what each one decides.
- [ ] The `429` body and the `Retry-After` header.
- [ ] Which of your identities is exempt on this cluster, and one sentence on what would happen if the flood landed in a level your own `kubectl` uses.

??? question "Check yourself"
    A team's CronJobs and a critical controller both run as ServiceAccounts in the built-in `service-accounts` FlowSchema. The CronJobs start flooding the apiserver. Why might the controller still be fine?

    ??? success "Answer"
        `service-accounts` uses distinguisher `ByUser`. Each ServiceAccount is its own flow, so shuffle sharding keeps the controller out of most of the CronJobs' queues. `workload-low` is also large and can borrow seats.

## Clean up

```sh
jobs -p | xargs -r kill
kubectl delete flowschema drill
kubectl delete prioritylevelconfiguration drill
kubectl delete ns load
kubectl get --raw /metrics | grep apiserver_flowcontrol_current_inqueue_requests
```

The last command should show zero for every level.

**Keep `pair` running.**
