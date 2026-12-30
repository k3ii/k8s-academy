<a id="the-four-paths-and-what-p0-wired"></a>
# The four communication paths, three of them already built in P0

!!! abstract "At a glance"
    **You will build:** a four-row table. Each row is one communication path from `network/networking.md`, the [P0](../../phases/00-linux-primitives.md) lab that already built it by hand, the command that proves it, and **what a CNI plugin must do so the path holds for pods**. This table is the input to [lab 8](08-add-and-del-that-cnitool-accepts.md): each row becomes a line of the `ADD` handler, or an admission that the plugin does not do that part.

    **Before you start:** no cluster. This runs on [`forge`](../../strands/lab-topologies.md#build-guest), a Debian guest with a kernel and root. You need P0 and nothing else: [the link/address/route triple](../00/09-link-address-route.md), [the bridge for three](../00/10-a-bridge-for-three.md) and [the masquerade rule](../00/11-masquerade-out.md). If you can't reproduce those three from memory in five minutes, go back and re-run them first; [the phase's prerequisite row](../../phases/07-networking.md) says the same.

## Why this matters

Most of pod networking is P0's veth, bridge and NAT, so this lab doesn't re-teach them. It finds the one path P0 never built: several processes sharing **one** netns, which is where the first Kubernetes-specific failure lives. The first cluster comes up in [lab 2](02-the-kernel-both-sides-must-share.md), on purpose.

## Setup

### 1. Log in to `forge` as root

```sh
ssh zain@10.10.10.125
sudo -i
```

:white_check_mark: **Expect:** a root prompt on `forge`.

## Steps

### 1. Rebuild P0's bridge

Type it from your P0 notes, not from here:

```sh
ip netns add ns1; ip netns add ns2
ip link add br-pods type bridge; ip link set br-pods up; ip addr add 10.244.0.1/24 dev br-pods
for n in 1 2; do
  ip link add veth$n type veth peer name eth0 netns ns$n
  ip link set veth$n master br-pods up
  ip netns exec ns$n ip link set lo up
  ip netns exec ns$n ip addr add 10.244.0.1$n/24 dev eth0
  ip netns exec ns$n ip link set eth0 up
  ip netns exec ns$n ip route add default via 10.244.0.1
done
ip netns exec ns1 ping -c2 10.244.0.12
```

:white_check_mark: **Expect:** the ping works, with no NAT, no proxy and no encapsulation anywhere.

**Why:** this is the model's first rule seen rather than stated: pods talk to pods at their own addresses.

### 2. Serve on loopback and try from both sides

A pod is several processes in one netns. Start a server bound to loopback, then reach it from a second process in the same netns and from the other netns:

```sh
ip netns exec ns1 python3 -m http.server 8080 --bind 127.0.0.1 &
sleep 1
ip netns exec ns1 curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/     # second process, same netns
ip netns exec ns2 curl -s -m 2 -o /dev/null -w '%{http_code}\n' http://10.244.0.11:8080/
```

:white_check_mark: **Expect:** `200` from inside `ns1`. From `ns2`, `000` at once: the connection is refused, because nothing listens on `10.244.0.11`.

:warning: **If the first `curl` fails too,** `lo` is down in `ns1`. A new netns starts with `lo` down and no `127.0.0.1`, which is why step 1 brings it up. In a pod, the runtime does this itself with the `loopback` plugin, before your plugin runs.

### 3. Rebind to all addresses and try again

```sh
kill %1
ip netns exec ns1 python3 -m http.server 8080 --bind 0.0.0.0 &
sleep 1
ip netns exec ns2 curl -s -m 2 -o /dev/null -w '%{http_code}\n' http://10.244.0.11:8080/
kill %1
```

:white_check_mark: **Expect:** `200` from `ns2`.

**Why:** the process didn't change and the network didn't change. Only the bind address did. That is the whole difference between "my sidecar can reach it" and "the Service has no healthy endpoints": path 1 versus path 2.

### 4. Fill in the table

Four rows. The third has no P0 lab, on purpose:

| Path | Built by hand in | Proved by | What a CNI must do |
|---|---|---|---|
| container ↔ container in one pod | *nothing in P0*: one netns held one workload | `curl 127.0.0.1:8080` from a second `ip netns exec` | nothing: the sandbox netns already exists when `ADD` is called |
| pod ↔ pod, same node | [P0 lab 10](../00/10-a-bridge-for-three.md) | `ping` between the two netns | veth pair, bridge enslavement, address, route |
| pod ↔ pod, **different nodes** | — | *you can't, on one guest* | the part [lab 11](11-two-nodes-two-pod-cidrs-no-route.md) finds missing |
| pod → outside the cluster | [P0 lab 11](../00/11-masquerade-out.md) | `ping 1.1.1.1` from `ns1` | one `MASQUERADE` rule, or a plugin in the chain that writes it |

Then answer from `network/networking.md`, one sentence each: what does the design doc forbid between pods, and which row makes an overlay network necessary?

:white_check_mark: **Expect:** the doc forbids NAT between pods. The different-nodes row is the one that needs an overlay, or routes.

## Takeaway

> Three of the four paths are P0's veth, bridge and NAT. The new one is several processes sharing one netns, where a bind address decides who can reach you.

## Write down

- [ ] The four-row table above. [Lab 8](08-add-and-del-that-cnitool-accepts.md) turns its last column into code.
- [ ] The two one-sentence answers from `network/networking.md`.

## Clean up

```sh
ip netns del ns1; ip netns del ns2; ip link del br-pods
ip netns list; ip -br link show type bridge
```

Both listing commands must print nothing from this lab. A leaked netns stays invisible until [lab 7](07-what-replaces-stage-1.md) puts a real plugin into one and gets the wrong answer. There is no topology to release yet.

??? info "Resource notes"
    Two netns and a bridge on a guest that is already running: single-digit MiB, and nothing taken from the [ceiling](../../strands/lab-topologies.md#ceiling). `forge` stays at 1536MB for the whole of P7, and [the index says why](README.md).
