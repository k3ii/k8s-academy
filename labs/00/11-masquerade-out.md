<a id="masquerade-out"></a>
# The namespace reaches the internet through one NAT rule

!!! abstract "At a glance"
    **You will learn:** a namespace on a private bridge reaches the outside world only once you add three things: a default route that points at the bridge, forwarding on the host, and a `MASQUERADE` rule that rewrites its source address on the way out. Remove either one and you can name which from the symptom.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, you are root, and you've built the bridge in [lab 10](10-a-bridge-for-three.md). The guest itself sits behind [`factory`'s own NAT](../../strands/lab-topologies.md#access), so you're about to build a second layer of exactly the same thing.

## Why this matters

Lab 10's namespaces can talk to each other and to the host, but not beyond. Pod egress works the same way it will here: a default route to the node, and a NAT rule that makes the traffic look like it came from the node. The two failure modes look very different, and telling them apart quickly is a real debugging skill.

## Steps

### 1. Rebuild the bridge and namespace `a`

Same as [lab 10](10-a-bridge-for-three.md), with one namespace:

```sh
ip link add br0 type bridge
ip link set br0 up
ip addr add 10.0.0.1/24 dev br0
ip netns add a
ip link add veth-a type veth peer name eth0 netns a
ip link set veth-a master br0
ip link set veth-a up
ip netns exec a ip link set lo up
ip netns exec a ip link set eth0 up
ip netns exec a ip addr add 10.0.0.11/24 dev eth0
```

:white_check_mark: **Expect:** `ip netns exec a ping -c2 10.0.0.1` works.

### 2. Try to reach the guest's gateway

```sh
ip netns exec a ping -c2 10.10.10.1
```

:white_check_mark: **Expect:** it fails. Read the error: `Network is unreachable`.

### 3. Add a default route

Slow down here. This is the step that teaches the most.

```sh
ip netns exec a ip route add default via 10.0.0.1
ip netns exec a ip route
ip netns exec a ping -c2 10.10.10.1
```

In a second session, watch both sides of the guest while the ping runs: the bridge, where the namespace's packets arrive, and the guest's uplink, where they would leave.

```sh
tcpdump -ni any icmp and host 10.10.10.1
```

With `-i any`, each line names the interface the packet was seen on.

:white_check_mark: **Expect:** the ping *still* fails, but differently. There's no error, just silence. `tcpdump` shows echo requests from `10.0.0.11` on `br0`, and none on the uplink.

**Why:** the packet reached the host, but the host isn't a router yet. Forwarding is off, so it drops packets that aren't addressed to it.

### 4. Turn on forwarding

```sh
sysctl -w net.ipv4.ip_forward=1
ip netns exec a ping -c2 10.10.10.1
```

:white_check_mark: **Expect:** `sysctl net.ipv4.ip_forward` reads `1`. The ping still fails, but `tcpdump` now shows the requests on the uplink too, still with source `10.0.0.11`, and no replies.

**Why:** the far side has no route to `10.0.0.0/24`, so the reply has nowhere to go. Silence with requests leaving the uplink is the signature of missing NAT. `Network is unreachable` is the signature of a missing route.

### 5. Add the NAT rule

```sh
iptables -t nat -A POSTROUTING -s 10.0.0.0/24 ! -o br0 -j MASQUERADE
ip netns exec a ping -c2 10.10.10.1
```

:white_check_mark: **Expect:** the ping works.

**Why:** `MASQUERADE` rewrites the source to the guest's own `10.10.10.192`, so the replies find their way home.

### 6. Reach the internet and watch the counters

```sh
ip netns exec a ping -c2 1.1.1.1
iptables -t nat -L POSTROUTING -v -n
```

:white_check_mark: **Expect:** the ping works, and the packet and byte counters on the rule go up once per connection, not once per packet.

### 7. Break it two different ways

Delete the rule and ping again:

```sh
iptables -t nat -D POSTROUTING -s 10.0.0.0/24 ! -o br0 -j MASQUERADE
ip netns exec a ping -c2 1.1.1.1
```

Then put the rule back and turn forwarding off instead:

```sh
iptables -t nat -A POSTROUTING -s 10.0.0.0/24 ! -o br0 -j MASQUERADE
sysctl -w net.ipv4.ip_forward=0
ip netns exec a ping -c2 1.1.1.1
```

:white_check_mark: **Expect:** two different failures, both silent. Without the rule, requests leave the uplink with source `10.0.0.11` and no reply returns, as in step 4. With forwarding off, requests reach `br0` and stop there, as in step 3.

## Takeaway

> `Network is unreachable` means no route: the packet was never sent. Silence with visible egress means no NAT: the reply has nowhere to return to.

The `-j MASQUERADE` you wrote is the same target every CNI installs for pod egress. Only the chain it lands in, and who wrote it, differ.

## Write down

- [ ] The two symptoms next to their causes, as in the takeaway.
- [ ] Where the packets stopped with forwarding off, and where they stopped without NAT.

??? question "Check yourself"
    A pod can't reach the internet. `tcpdump` on the node's bridge shows its requests leaving with the pod's own IP as the source. What's missing?

    ??? success "Answer"
        NAT. The packets leave with a private source address that the far side can't route back to. A missing route would fail instantly with `Network is unreachable` and nothing would appear on the bridge.

## Clean up

```sh
iptables -t nat -D POSTROUTING -s 10.0.0.0/24 ! -o br0 -j MASQUERADE
sysctl -w net.ipv4.ip_forward=0
ip netns del a
ip link del br0
iptables -t nat -L -n
```

:warning: **Check that `iptables -t nat -L -n` is back to empty.** A leftover NAT rule survives every namespace you delete and will silently affect [the capstone](20-container-from-scratch.md). Keep the guest up.
