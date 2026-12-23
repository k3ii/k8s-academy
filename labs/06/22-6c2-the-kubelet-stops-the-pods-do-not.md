<a id="6c2-the-kubelet-stops-the-pods-do-not"></a>
# 6.C2 — Stop the kubelet under load and time everything that does not happen

!!! abstract "At a glance"
    **You will learn:** the kubelet isn't in the data path. Stop it and every container keeps running and keeps answering on its pod IP. What breaks is the cluster's *picture* of the node, on the schedule you computed from the Lease. That picture has teeth: once the node is `Unknown`, its pods are marked not ready and the Service stops sending them traffic, even though nothing on the node has changed.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with the default kubelet configuration restored. You need [the two heartbeats](21-two-heartbeats-two-frequencies.md): this drill scores that arithmetic.

## Why this matters

This is [drill 6.C2](../../phases/06-kubelet-node.md#chaos). It answers two questions: why pods keep running while their node is `NotReady`, and when eviction begins. The fault is [`systemctl stop`](../../strands/chaos.md#manual-drills), with no chaos tooling. Nothing a tool would inject here is more precise.

## Setup

### 1. Put real load on the worker

"Nothing broke" is only interesting if something was running:

```sh
kubectl create ns c2
kubectl -n c2 create deployment web --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --replicas=3 -- /agnhost netexec --http-port=8080
kubectl -n c2 patch deployment web -p '{"spec":{"template":{"spec":{"nodeSelector":{"kubernetes.io/hostname":"pair-worker"}}}}}'
kubectl -n c2 expose deployment web --port=8080
kubectl -n c2 rollout status deployment web
kubectl -n c2 get svc web -o jsonpath='{.spec.clusterIP}{"\n"}'
kubectl -n c2 get pods -o wide
```

:white_check_mark: **Expect:** three `web` pods `Running` on `pair-worker`, and the Service's ClusterIP. Note one pod's IP for step 3.

### 2. Drive traffic continuously

In its own terminal, so an interruption shows up as a gap rather than a memory:

```sh
ssh zain@10.10.10.130 'CLUSTERIP=<web service IP>; while :; do \
  printf "%s %s\n" "$(date +%T)" "$(curl -s -m 2 -o /dev/null -w %{http_code} http://$CLUSTERIP:8080/)"; sleep 1; done' | tee /tmp/c2-traffic.log
```

:white_check_mark: **Expect:** one line a second, each ending in `200`.

## Steps

Record the wall-clock time at every step.

### 1. Stop the kubelet, and only the kubelet

```sh
ssh zain@10.10.10.131 'date +%T; sudo systemctl stop kubelet'
```

:white_check_mark: **Expect:** the stop time printed. The traffic log keeps printing `200`.

### 2. Watch the node and the Lease

Leave the watch running. Read the Lease every 10 seconds:

```sh
kubectl get nodes -w -o custom-columns=NAME:.metadata.name,READY:'.status.conditions[?(@.type=="Ready")].status',REASON:'.status.conditions[?(@.type=="Ready")].reason'
kubectl -n kube-node-lease get lease pair-worker -o jsonpath='{.spec.renewTime}{"\n"}'
```

:white_check_mark: **Expect:**

- `renewTime` stops moving at its last renewal before the stop.
- At about the latency you computed in lab 21, `Ready` becomes **`Unknown`**, not `False`, with reason `NodeStatusUnknown`.
- At about the same moment, the traffic log switches from `200` to `000`.

**Why `Unknown`:** nobody has said the node is unhealthy, only that nobody has heard from it. That's the honest value.

**Why the traffic stops:** when the node goes `Unknown`, the node-lifecycle controller marks every pod on it `Ready=False` (`MarkPodsNotReady`). The EndpointSlice controller then lists those endpoints as not ready, and `kube-proxy` stops routing to them. All three replicas are on this node, so the Service has no ready endpoints left.

### 3. Confirm what's still true on the node

```sh
ssh zain@10.10.10.131 'sudo crictl ps | head; systemctl is-active containerd kubelet'
ssh zain@10.10.10.130 'curl -s -m 2 -o /dev/null -w "%{http_code}\n" http://<a web pod IP>:8080/'
```

:white_check_mark: **Expect:**

- The `web` containers still running. `containerd` is `active`, `kubelet` is `inactive`.
- `200` from the pod IP, while the ClusterIP returns `000`.

**Why:** the kubelet started the containers, but containerd supervises them. The kubelet's death isn't theirs. The pods still serve; only the cluster's routing has given up on them.

### 4. Try to change something

```sh
kubectl -n c2 scale deployment web --replicas=5
kubectl -n c2 get pods -o wide
kubectl -n c2 delete pod <one of the running pods> --wait=false
kubectl -n c2 get pods
```

:white_check_mark: **Expect:**

- The new pods stay `Pending`: two from the scale-up, and one the ReplicaSet creates to replace the pod you deleted. If the node wasn't tainted yet, they're bound to `pair-worker` and never start. If it was, they aren't scheduled at all: the `nodeSelector` allows only this node.
- The deleted pod shows `Terminating`, and stays that way.

**Why:** the API server accepted the delete and set a `deletionTimestamp`. The only component that can stop the container and confirm it is the one you stopped. **A `Terminating` pod that never terminates is a node problem.**

### 5. Read the taints and the eviction timer

```sh
kubectl get node pair-worker -o jsonpath='{range .spec.taints[*]}{.key}={.effect}{"\n"}{end}'
kubectl -n c2 get pods -o jsonpath='{.items[0].spec.tolerations}' | jq
```

:white_check_mark: **Expect:**

- `node.kubernetes.io/unreachable=NoExecute` and `node.kubernetes.io/unreachable=NoSchedule`.
- The pods tolerate `unreachable` for `tolerationSeconds: 300`. Eviction begins 300 seconds after the taint. If you start the kubelet before then, it never begins.

### 6. Start the kubelet and time the recovery

```sh
ssh zain@10.10.10.131 'date +%T; sudo systemctl start kubelet'
kubectl -n c2 get pods -o wide
```

:white_check_mark: **Expect:** within seconds:

- `Ready=True` on the node, and the taints gone.
- The traffic log back to `200`.
- The `Terminating` pod gone, and five `web` pods `Running`.

**Why:** the kubelet re-lists its pods, finds the running containers, adopts them, reports them ready, and completes the deletion it never saw.

## Takeaway

> Stopping the kubelet stops the cluster's view of the node, not its containers. After the grace period the Service stops using them anyway, and after 300 seconds more the pods would be evicted.

## Write down

- [ ] The timeline with real timestamps: stop → last Lease renewal → `Ready=Unknown` → traffic `000` → taint → kubelet start → `Ready=True` → traffic `200` → deletion completed.
- [ ] Beside each interval, the setting that governs it.
- [ ] The comparison with [lab 21's](21-two-heartbeats-two-frequencies.md) prediction, and the reason for any difference.

## Clean up

```sh
kubectl delete ns c2
ssh zain@10.10.10.131 'systemctl is-active kubelet'
```

The second command must print `active`. Kill the traffic loop, and keep `/tmp/c2-traffic.log`. **The topology stays.**

??? info "Resource notes"
    Three small `agnhost` pods, a few tens of MB. No change to the 6.5GB steady state.
