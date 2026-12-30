<a id="a-drop-decided-by-a-map-entry"></a>
# A drop your program decides, on a veth your plugin made, at a hook that sees the ClusterIP

!!! abstract "At a glance"
    **You will build:** `counter.c` extended into a drop-by-map program, attached to **a real pod's host-side veth on `10.10.10.131`**. It drops traffic whose destination matches an entry in a hash map. A four-row prediction table, scored, shows exactly where the tc hook sits relative to netfilter.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with the `svc` namespace's `web` Service from [lab 16](16-a-clusterip-followed-to-its-kube-sep.md). You need [lab 28](28-a-counter-loaded-attached-read-detached.md) for the load/attach/detach machinery and [lab 10](10-the-plugin-the-kubelet-calls.md) for the veth: on `.131`, **the interface this program attaches to was created by the CNI plugin you wrote**. The program goes on `.131` only. `.130` and the control plane stay untouched, for [the same safety reason lab 10 gave](10-the-plugin-the-kubelet-calls.md).

## Why this matters

The phase's two build artifacts meet on one link, which is why this lab ends module 7.5 rather than starting it. The program is loaded once and the policy changes underneath it, in a map. That's what makes an eBPF datapath interesting, and it's what [lab 31](31-kube-proxy-replaced-by-map-lookups.md) finds Cilium relying on for every Service in the cluster. The prediction table answers a question you'll need in [lab 32](32-the-prediction-scored-at-the-datapath.md): at this hook, does a packet carry the Service address or the backend address?

## Setup

### 1. Read before predicting

| Read | Answer from it |
|---|---|
| `lifeofapacket.rst` ([item 28](../../strands/source-reading.md#area-5-networking)) | **List the hooks in the order a packet meets them** — XDP, tc ingress, tc egress, socket-level — and say which have an `skb` and which don't. |
| The same document, on enforcement | At which hook is **policy** enforced, and at which is the **service translation** done? Are they the same hook? |
| `iptables.rst` | State its contrast with kube-proxy in one sentence without the word *faster*. It names a *place in the pipeline*, and that's the claim this lab tests. |

:white_check_mark: **Expect:** three short answers in your notes.

### 2. Find the pod's host-side veth

Pick a `web` pod as the client, and a **different** `web` pod as `PODIP`. From `forge`:

```sh
kubectl -n svc get pods -o wide            # all three web pods run on the worker
kubectl -n svc get svc web -o jsonpath='{.spec.clusterIP}{"\n"}'
```

Then on the worker:

```sh
ssh zain@10.10.10.131
POD=$(sudo crictl pods -q --namespace svc --name <webpod>)
PID=$(sudo crictl inspect --output go-template --template '{{.info.pid}}' $(sudo crictl ps -q --pod $POD | head -1))
sudo nsenter -t $PID -n ip -o link show eth0          # eth0@ifN: N is the host-side ifindex
IFINDEX=$(sudo nsenter -t $PID -n ip -o link show eth0 | sed -n 's/.*@if\([0-9]*\).*/\1/p')
ip -o link | awk -F': ' -v i="$IFINDEX" '$1==i {split($2,a,"@"); print a[1]}'   # the host-side name
ip -d link show <hostveth>
```

:white_check_mark: **Expect:** one interface name, and `ip -d link` showing a `veth` whose creation you can point at in [your own plugin's code](08-add-and-del-that-cnitool-accepts.md). Write the name down.

**Why `ip link` and not `/sys/class/net/eth0/iflink`:** `nsenter -n` switches only the network namespace. `/sys` is still the host's mount, so that path would read the *host's* `eth0`.

## Build

One map and one branch on top of the existing program:

```
bpf/drop.c     BPF_MAP_TYPE_HASH  key __be32 dst_ip, value __u64 dropped
               pinned by name under /sys/fs/bpf (LIBBPF_PIN_BY_NAME)
               parse L2 → L3 with a data_end bounds check on every read
               lookup dst; on hit, __sync_fetch_and_add the counter and return TC_ACT_SHOT
               on miss, return TC_ACT_OK
gen.go         one more line: //go:generate bpf2go -cc clang -target bpfel drop bpf/drop.c
cmd/counter/main.go   -drop-ip flag, and -map-set/-map-del that open the pinned map
                      and insert/delete a key at runtime, without reloading
```

**Why pin:** `-map-set` runs as a second process. It can only change the map the running program reads if it can find that map, and the pin at `/sys/fs/bpf/drop_map` is how it finds it. In `cilium/ebpf`, load with `CollectionOptions{Maps: MapOptions{PinPath: "/sys/fs/bpf"}}`.

## Steps

### 1. Predict all four rows

Write each answer, `DROPPED` or `THROUGH`, before anything is attached. `CLUSTERIP` is `web`'s ClusterIP. `PODIP` is the address of a `web` pod other than the client:

| # | Attached at | Map key | Traffic | Prediction |
|---|---|---|---|---|
| 1 | ingress on host veth | `CLUSTERIP` | pod runs `curl http://CLUSTERIP/hostname` | |
| 2 | ingress on host veth | `PODIP` | pod runs `curl http://CLUSTERIP/hostname` | |
| 3 | ingress on host veth | `PODIP` | pod runs `curl http://PODIP:8080/hostname` | |
| 4 | egress on host veth | `CLUSTERIP` | pod runs `curl http://CLUSTERIP/hostname` | |

:white_check_mark: **Expect:** four committed answers.

### 2. Build on `forge` and copy to the worker

```sh
cd ~/src/k8s-academy/build/07-ebpf-academy && go generate ./... && go build -o /tmp/counter ./cmd/counter
scp /tmp/counter zain@10.10.10.131:/tmp/counter
```

:white_check_mark: **Expect:** the build passes the verifier at load time in the next step. That's the gate, as in [lab 28](28-a-counter-loaded-attached-read-detached.md).

### 3. Run rows 1 to 3

Run `counter` on `.131`, and `kubectl` from `forge`:

```sh
# on .131
sudo /tmp/counter -iface <hostveth> -attach=tcx -dir=ingress -drop-ip <CLUSTERIP> &
# on forge
kubectl -n svc exec <webpod> -- curl -sS -m3 http://<CLUSTERIP>/hostname; echo "exit=$?"
# on .131
sudo bpftool map dump name drop_map
sudo /tmp/counter -map-set <PODIP> -map-del <CLUSTERIP>          # policy change, no reload
# on forge
kubectl -n svc exec <webpod> -- curl -sS -m3 http://<CLUSTERIP>/hostname; echo "exit=$?"
kubectl -n svc exec <webpod> -- curl -sS -m3 http://<PODIP>:8080/hostname; echo "exit=$?"
```

:white_check_mark: **Expect:**

- **Row 1 `DROPPED`:** a timeout (`exit=28`), and the map counter for `CLUSTERIP` above zero.
- **Row 2 `THROUGH`:** a hostname back.
- **Row 3 `DROPPED`:** a timeout.

**Why rows 1 and 2 disagree, which is the lab:** a packet leaving the pod still carries the **ClusterIP** as its destination when it reaches the host-side veth. The DNAT to a pod address happens in netfilter's `nat` `prerouting`, and **tc ingress runs before that**. Same packet, same pod, two answers, decided by *where in the pipeline you stood*.

**Why a timeout and not a refusal:** `TC_ACT_SHOT` drops the packet silently. No RST and no ICMP go back, so `curl` waits out `-m3`.

### 4. Run row 4

```sh
# on .131
sudo pkill -x counter
sudo /tmp/counter -iface <hostveth> -attach=tcx -dir=egress -drop-ip <CLUSTERIP> &
# on forge
kubectl -n svc exec <webpod> -- curl -sS -m3 http://<CLUSTERIP>/hostname; echo "exit=$?"
```

:white_check_mark: **Expect:** **`THROUGH`**, and the drop counter stays at zero.

**Why, the direction trap:** on a **host-side** veth, "egress" is traffic going *toward the pod*. The request never passes this hook. The reply does, but by then the reverse NAT has run, so the ClusterIP is its **source**, and the destination is the client pod. A lookup keyed on destination never matches. Name the two directions from the host's point of view, not the pod's, once, and you won't get it wrong again.

### 5. Verify from outside

Three witnesses, none of them your program's own output. On `.131`:

```sh
sudo bpftool prog show | grep -i sched_cls
sudo bpftool map dump name drop_map
sudo nft list counters 2>/dev/null | head
sudo conntrack -L -d <CLUSTERIP> 2>/dev/null | head
```

:white_check_mark: **Expect:**

- No `conntrack` entry for the dropped flows: the packet never reached the connection tracker.
- **Nothing in Kubernetes reports any of it**: no event, no readiness change, no log line, a healthy Service, three `Ready` endpoints.

**Why:** that's [lab 19's silence](19-7c3-delete-one-endpoint-rule.md) at a different layer, and the shape of the enforcement proof [the capstone](34-the-capstone-a-network-you-wrote-and-a-drop-you-can-point-at.md) asks for.

## Gate

The verifier, as in [lab 28](28-a-counter-loaded-attached-read-detached.md). This program gives it more to check: every read past the L2 header needs a `data_end` comparison the verifier can follow. If it loaded first time, delete one bounds check, rebuild and load.

:white_check_mark: **Expect:** the load fails with a packet-access error. A bounds check that was never load-bearing is decoration.

## Takeaway

> tc ingress on the pod's veth runs before kube-proxy's DNAT, so the hook sees the ClusterIP, never the backend.

## Write down

- [ ] The scored four-row table.
- [ ] One sentence placing tc ingress relative to netfilter's `nat prerouting`, with rows 1 and 2 as the evidence.
- [ ] The answer this hands to **row 8 of [lab 24's](24-the-semantics-are-in-the-comments.md) prediction table**: an egress policy evaluated at this hook sees a Service address, not a backend address. That's now a measured mechanism, not a claim you read. [Lab 32](32-the-prediction-scored-at-the-datapath.md) scores that row against Cilium; don't score it here.

## Clean up

Detach, then prove the pod is well. A leaked drop program is the most confusing possible starting state for a Cilium install. On `.131`:

```sh
sudo pkill -x counter
sudo rm -f /sys/fs/bpf/drop_map
sudo bpftool prog show | grep -ci sched_cls          # expect 0
sudo tc filter show dev <hostveth> ingress ; sudo tc filter show dev <hostveth> egress
```

Then from `forge`:

```sh
kubectl -n svc exec <webpod> -- curl -sS -m3 http://<CLUSTERIP>/hostname; echo
```

The `curl` must print a hostname. **The topology stays**, and [lab 31](31-kube-proxy-replaced-by-map-lookups.md) begins by removing two things from it.

??? info "Resource notes"
    One Go binary and one loaded program on `.131`, inside the worker's 2048MB. Unchanged: `pair` at 5.0GB, [`forge` at 1536MB](../../strands/build-mechanics.md#forge), Chaos Mesh's 582Mi still resident. This is the last lab before [lab 31](31-kube-proxy-replaced-by-map-lookups.md) makes room for Cilium; [the index](README.md) has the order.
