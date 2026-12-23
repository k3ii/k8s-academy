<a id="the-capstone-trace"></a>
# The capstone: a pod dies, and a Service stops sending it traffic — half cited, half owed

!!! abstract "At a glance"
    **You will build:** [corpus trace #2](../../strands/source-reading.md#trace-pod-dies), written up end to end: from a container exiting on the worker to its nftables rules disappearing on the other node. The Area 7 hops carry `file:line` a hostile reader could check. The far half carries live evidence, plus an explicit statement of which citations are owed to [P7](../../phases/07-networking.md).

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued for the last time. **This lab destroys it.** You need [relist](03-relist-and-the-threshold-it-checks.md) for the first hop and [`syncLoopIteration`](24-one-hundred-lines-of-select.md) for the machinery around it.

## Why this matters

[The phase's capstone section](../../phases/06-kubelet-node.md#capstone) sets the split and the standard. This lab is how you produce the evidence. Every hop is directly observable, which is why this is the corpus's best mid-curriculum trace. The trace proves the seam by observation now, and P7 comes back to cite the far end in source.

## Setup

### 1. Create a Service with two endpoints

Losing one of two endpoints is a change, not an outage:

```sh
kubectl create ns trace
kubectl -n trace create deployment web --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --replicas=2 -- /agnhost netexec --http-port=8080
kubectl -n trace expose deployment web --port=8080
kubectl -n trace get pods -o wide
kubectl -n trace get endpointslice -o wide
```

:white_check_mark: **Expect:** two `Running` pods, both on `pair-worker` (the control plane's taint keeps them off `pair-cp`), and an EndpointSlice listing both IPs. Pick one as the victim and note its IP.

### 2. Capture the "before" on the control plane

`kube-proxy` programs the rules on every node. Read them on `.130`, the node not running the victim:

```sh
ssh zain@10.10.10.130 'sudo nft list ruleset > /tmp/before.nft; grep -c . /tmp/before.nft; grep -n "<victim pod IP>" /tmp/before.nft'
```

:white_check_mark: **Expect:** a line count, and a few lines that mention the victim's IP.

### 3. Start the live captures

The pod's `restartPolicy` is `Always`, so the kubelet restarts the killed container within seconds. A before/after dump taken a minute later would show no difference. Record the change as it happens:

```sh
kubectl -n trace get endpointslice -w -o json \
  | jq -c --unbuffered '{t: (now|todate), eps: [.endpoints[] | {a: .addresses[0], ready: .conditions.ready}]}' > /tmp/eps.log &
ssh zain@10.10.10.130 'sudo timeout 120 nft monitor' > /tmp/nft-monitor.log &
```

:white_check_mark: **Expect:** both running in the background, and `/tmp/eps.log` already holding one line with two `ready: true` endpoints.

## Steps

### 1. Kill one container and timestamp it

```sh
ssh zain@10.10.10.131 'sudo crictl ps --name web'
ssh zain@10.10.10.131 'date +%T.%N; sudo crictl stop --timeout 0 <the victim container id>'
```

:white_check_mark: **Expect:** a wall-clock time to the nanosecond, and the container gone from `crictl ps`, briefly.

### 2. Collect the evidence, in this order

```sh
ssh zain@10.10.10.131 'sudo journalctl -u kubelet -o short-precise --since "-2 min" | grep -i -e pleg -e "container died" -e status'
kubectl -n trace get pod <victim> -o jsonpath='{.status.containerStatuses[0].lastState}{"\n"}{.status.containerStatuses[0].restartCount}{"\n"}'
cat /tmp/eps.log
grep -n "<victim pod IP>" /tmp/nft-monitor.log
ssh zain@10.10.10.130 'sudo nft list ruleset > /tmp/after.nft; diff /tmp/before.nft /tmp/after.nft'
```

:white_check_mark: **Expect:**

- A `lastState.terminated` and `restartCount: 1`: the pod died and the kubelet brought the container back.
- In `/tmp/eps.log`, the victim's endpoint flips to `ready: false` and then back to `true`, a few seconds apart. The other endpoint never changes.
- In `/tmp/nft-monitor.log`, the rules naming the victim's IP deleted, then added again. Everything else is untouched.
- In the final `diff`, no change to the lines naming the victim: its rules are back. Packet counters may differ.

**Why:** the whole path, from container exit to rule deletion, completes in a second or two. The small, specific change is the entire argument that a Service is a set of rules, not a process.

### 3. Write the six hops

Each hop owes you specific evidence:

| Hop | Evidence required |
|---|---|
| The container exits; the runtime records it | `crictl` state, and the timestamp |
| `relist` notices and emits `ContainerDied` | **`file:line` in `pleg/generic.go`** for the emission, plus the kubelet log line |
| The status manager writes the new pod status to the API server | **`file:line` in `status_manager.go`** for the version bookkeeping: the check that stops it writing a status older than one already sent |
| The EndpointSlice reconciler marks the endpoint not ready | the `ready` flip in `/tmp/eps.log`. **Citation owed to P7.** |
| `kube-proxy`'s change tracker picks up the watch event | the proxy's log or metrics on `.130`. **Citation owed to P7.** |
| `syncProxyRules` reprograms nftables | the delete in `/tmp/nft-monitor.log`. **Citation owed to P7.** |

:white_check_mark: **Expect:** six rows, each with a timestamp, two source citations, three pieces of live evidence.

**Why the status manager hop is worth the reading:** its version check stops a slow status write from resurrecting a stale endpoint after a fast one has already removed it. It's invisible from outside until it fails.

### 4. Name the three debts

:white_check_mark: **Expect:** you can't cite the last three hops honestly, **and that's the correct outcome.** Write them as observed facts with the citation marked as owed. Name `kubelet-cri-networking.md` as the seam, and say in one line what P7 has to produce for each. A trace that admits its boundary is worth more than one that guesses across it. P7 opens by paying exactly these three debts.

### 5. Commit the write-up

```sh
ssh zain@10.10.10.125 'cd ~/src/k8s-academy && git add -A && git commit -m "P6 capstone: trace #2" && git push'
```

:white_check_mark: **Expect:** the push succeeds.

## Takeaway

> A pod's death reaches the Service through four components, and you can watch every hop. Citing them is a different job, and half of it belongs to P7.

## Write down

- [ ] The six-hop trace with timestamps.
- [ ] Two source citations, three pieces of live evidence, three named debts.
- [ ] [The phase's gate](../../phases/06-kubelet-node.md#gate) is whether this survives a hostile reader. Mark any claim you couldn't re-produce on demand.

## Clean up

The phase ends here. Stop the background captures (`kill %1 %2`), then tear down [the standard way](../../strands/lab-topologies.md#teardown):

```sh
just tofu labs destroy
```

**The topology goes**, and with it Chaos Mesh and the monitoring stack. Both are re-installed from their charts when a later phase wants them, which is why neither was ever uninstalled by hand.

Confirm the phase left nothing behind:

```sh
ssh hopper 'qm list'                       # forge at 1536MB, nothing else running
ssh zain@10.10.10.125 'free -m; df -h /'
```

:white_check_mark: **Expect:** only `forge` in `qm list`. It's untouched: there's [no build artifact this phase](../../phases/06-kubelet-node.md), so no resize was needed, and it goes into [P7](../../phases/07-networking.md) exactly as it arrived.

??? info "Resource notes"
    Two small pods and a few rule dumps. Nothing about the capstone is tight. The phase's pressure was all in [module 6.6](25-the-stack-that-must-not-be-evicted.md), and it's behind you.
