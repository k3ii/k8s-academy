<a id="7c3-delete-one-endpoint-rule"></a>
# 7.C3 — one wrong DNAT, one third of the requests failing, and a repair you did not perform

!!! abstract "At a glance"
    **You will build:** drill [7.C3](../../phases/07-networking.md#chaos), by hand. A Service that fails for a **predictable fraction** of requests, the exact rule that causes it named before you measure the symptom, and a measurement of what it takes for kube-proxy to undo your edit.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with kube-proxy in nftables mode and the `svc` namespace's three-endpoint Service from [lab 16](16-a-clusterip-followed-to-its-kube-sep.md). You need [lab 17](17-the-same-service-as-a-verdict-map.md) for the chain layout and [lab 18](18-the-tracker-between-two-syncs.md) for the sync metrics. `minSyncPeriod` must be back at its default.

## Why this matters

The object graph describes intent; the ruleset describes behaviour, and only the ruleset is what a packet meets. This drill breaks one rule and shows that nothing in the API notices. It is by hand, not through Chaos Mesh, because [the phase says so](../../phases/07-networking.md#chaos): **the lesson is reading the broken rule**, and a tool that injects the break also hides it. It also tests a common belief, that kube-proxy puts a hand-edited rule back on its next periodic sync.

## Steps

### 1. Predict before you touch anything

Three endpoints, one broken. Write down:

- what fraction of connections fail;
- the client-side error;
- whether `kubectl get endpointslice` shows anything wrong;
- whether the pods' probes go red;
- what `kubectl describe svc` says;
- how long until kube-proxy repairs the rule.

:white_check_mark: **Expect:** six written answers. Four of the first five should have the same answer. That shared answer is why this drill is worth running.

### 2. Break exactly one endpoint

On the worker, find the endpoint chains:

```sh
ssh zain@10.10.10.131
sudo -i
nft -a list table ip kube-proxy | grep -B4 'dnat to' | head -40
```

Note the **handle** of one `dnat to <pod-ip>:8080` rule and the chain it is in. Then repoint that DNAT at a port nothing listens on:

```sh
CH=<the endpoint chain name>; H=<the handle>; IP=<that pod's IP>
nft delete rule ip kube-proxy $CH handle $H
nft add rule ip kube-proxy $CH meta l4proto tcp dnat to $IP:9999
nft -a list chain ip kube-proxy $CH
```

:white_check_mark: **Expect:** the chain now ends in `dnat to <that pod's IP>:9999` with a new handle. Record the full rule and the time.

### 3. Measure the fraction

Ninety attempts, so a third is unmistakable. Run it from the Mac. The client pod lands on the worker, the only node you edited, because the control plane is tainted:

```sh
kubectl -n svc run c --rm -it --restart=Never --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --command -- \
  sh -c 'ok=0; bad=0; for i in $(seq 1 90); do
           if curl -s -m2 -o /dev/null http://web.svc/hostname; then ok=$((ok+1)); else bad=$((bad+1)); fi
         done; echo "ok=$ok bad=$bad"'
```

:white_check_mark: **Expect:** about `bad=30`. A single `curl -sS` that fails says `Connection refused`, not a timeout.

**Why refused:** the DNAT worked and the pod answered; it refused the port. Pointing the DNAT at a *different address* instead would give a timeout. Refused means something answered; timed out means nothing did. On a datapath fault, that is the first fork in the diagnosis.

### 4. Confirm the control plane sees nothing

```sh
kubectl -n svc get endpointslice -o json | jq -c '.items[].endpoints[]|{ip:.addresses[0],c:.conditions}'
kubectl -n svc describe svc web | tail -5
kubectl -n svc get pods -o wide
```

:white_check_mark: **Expect:** three `Ready` endpoints, a healthy Service, three healthy pods, and no event anywhere.

**Why:** every control-plane view describes intent, and the intent is unchanged. That gap is the drill.

### 5. Wait for a repair that does not come

Watch the rule, and kube-proxy's sync metrics, for three minutes. That is six default `syncPeriod`s:

```sh
date +%T; nft -a list chain ip kube-proxy $CH
curl -s http://127.0.0.1:10249/metrics | grep -E '^kubeproxy_sync_(full|partial)_proxy_rules_duration_seconds_count|^kubeproxy_sync_proxy_rules_last_timestamp_seconds'
# wait, checking every 30s
date +%T; nft -a list chain ip kube-proxy $CH
curl -s http://127.0.0.1:10249/metrics | grep -E '^kubeproxy_sync_(full|partial)_proxy_rules_duration_seconds_count|^kubeproxy_sync_proxy_rules_last_timestamp_seconds'
```

:white_check_mark: **Expect:** the `:9999` rule is still there after three minutes, and the sync counters have not moved.

**Why:** nothing watches the ruleset, and on an idle cluster kube-proxy does not sync at all. In 1.35 `syncPeriod` is only the retry interval after a failed sync. Without changes, kube-proxy runs at most once an hour (`FullSyncPeriod` in `pkg/proxy/util/utils.go`), and that hourly run is the only *full* sync. Every other sync is partial: it rewrites the chains of Services that changed and skips the rest (`skipServiceUpdate` in `pkg/proxy/nftables/proxier.go`). Your edit belongs to a Service that has not changed, so it stays.

### 6. Let kube-proxy repair it

Change the Service's endpoints, not the rule. From the Mac:

```sh
kubectl -n svc scale deployment web --replicas=4
kubectl -n svc rollout status deployment web
kubectl -n svc scale deployment web --replicas=3
```

Then on the worker:

```sh
date +%T; nft -a list chain ip kube-proxy $CH
```

:white_check_mark: **Expect:** within a second or two of the scale-up, the `:9999` rule is gone. Either the chain no longer exists, or it holds `dnat to <IP>:8080` again. Rerun step 3: `bad=0`.

**Why:** an endpoint change marks the whole Service as changed, so the next partial sync flushes and rewrites all of its chains, including the one you edited. You did not repair the rule; an unrelated change did. A corruption on a Service that never changes lasts up to an hour, and kube-proxy reports perfect health throughout.

### 7. Break the map every Service uses, briefly

This is the shape a real incident takes. Flush the map that dispatches *every* ClusterIP on the worker:

```sh
nft flush map ip kube-proxy service-ips
nft list map ip kube-proxy service-ips
```

From the Mac:

```sh
kubectl -n svc run c --rm -it --restart=Never --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --command -- \
  sh -c 'curl -sS -m3 http://web.svc/hostname; echo "exit=$?"'
```

Wait one minute and run the check again. Then go straight to **Clean up**.

:white_check_mark: **Expect:**

- An empty `elements` list in the map.
- The `curl` fails on name resolution: DNS is a ClusterIP too, so every Service on the node is down at once.
- After a minute, still broken. kube-proxy keeps its own record of the map's elements and only re-reads them on a full sync, so it believes nothing is missing.

**Why:** a total outage and a one-third degradation have the same recovery path, and neither is "the next sync". You cannot use `nft delete map` here: a rule references the map, so nft refuses with `Device or resource busy`.

## Takeaway

> The API describes intent; the ruleset is what the packet meets. kube-proxy rewrites a Service's rules when the Service changes, at most hourly when it does not, and never because the kernel drifted.

[7.C4](33-7c4-a-policy-that-reads-correct.md) is the same lesson at a different layer.

## Write down

- [ ] The prediction list with an observed column beside it.
- [ ] The exact rule you replaced, the measured failure fraction, and the time the broken rule survived.
- [ ] The three things that repair it: a change to that Service, the hourly full sync, a kube-proxy restart.
- [ ] One sentence naming what would make this fault permanent.

## Clean up

Force a full sync rather than waiting for it, and prove the Service is whole again:

```sh
kubectl -n kube-system rollout restart ds kube-proxy && kubectl -n kube-system rollout status ds kube-proxy
kubectl -n svc run c --rm -it --restart=Never --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --command -- \
  sh -c 'for i in $(seq 1 30); do curl -s http://web.svc/hostname; echo; done' | sort | uniq -c
```

:white_check_mark: **Expect:** three pod names, roughly ten each, and no failures. A restarted kube-proxy starts with a full sync, which re-reads every map and rewrites every chain.

**The topology stays.** [Lab 20](20-7c1-a-partition-named-by-path.md) needs the same Service and installs Chaos Mesh on this cluster.

??? info "Resource notes"
    Nothing added. Three pods that were already running, plus a short-lived client.
