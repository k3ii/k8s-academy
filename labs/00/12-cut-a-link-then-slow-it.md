<a id="cut-a-link-then-slow-it"></a>
# Chaos drill 0.C2 — sever a link, then merely delay it

!!! abstract "At a glance"
    **You will learn:** a severed link and a delayed link fail differently, at different layers and on different timescales. You can tell them apart from the client's output alone, without access to the network.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, you are root, and you know the two-namespace veth from [lab 9](09-link-address-route.md).

## Why this matters

A dead link is easy: things fail loudly and fast. A slow or lossy link is the dangerous one. Nothing is broken, every health check passes, and the workload is still unusable. No chaos tool is installed for this drill. [The standing principle](../../strands/chaos.md#principle) is that the mechanism is only the lesson when you inflict it by hand, and [Chaos Mesh doesn't arrive until Phase 6](../../phases/06-kubelet-node.md).

## Setup

Rebuild the veth pair from [lab 9](09-link-address-route.md):

```sh
ip netns add a
ip netns add b
ip link add veth-a type veth peer name veth-b
ip link set veth-a netns a
ip link set veth-b netns b
ip netns exec a ip link set lo up
ip netns exec a ip link set veth-a up
ip netns exec b ip link set lo up
ip netns exec b ip link set veth-b up
ip netns exec a ip addr add 10.0.0.1/24 dev veth-a
ip netns exec b ip addr add 10.0.0.2/24 dev veth-b
```

## Steps

### 1. Start a continuous ping

Run this in its own session and leave it where you can watch it:

```sh
ip netns exec a ping 10.0.0.2
```

:white_check_mark: **Expect:** a steady stream of replies.

### 2. Sever the link

From another session:

```sh
ip netns exec a ip link del veth-a
```

:white_check_mark: **Expect:** the ping reports `Network is unreachable` or `Destination Host Unreachable` **immediately**. Note the exact line and how long it took to appear.

**Why:** the route went away with the interface, so the kernel refuses to send at once.

### 3. Rebuild the pair

Stop the ping. Namespaces `a` and `b` still exist, so recreate only the pair:

```sh
ip link add veth-a type veth peer name veth-b
ip link set veth-a netns a
ip link set veth-b netns b
ip netns exec a ip link set veth-a up
ip netns exec b ip link set veth-b up
ip netns exec a ip addr add 10.0.0.1/24 dev veth-a
ip netns exec b ip addr add 10.0.0.2/24 dev veth-b
ip netns exec a ping 10.0.0.2
```

:white_check_mark: **Expect:** the ping works again. Leave it running.

### 4. Add latency instead

```sh
ip netns exec a tc qdisc add dev veth-a root netem delay 100ms
```

:white_check_mark: **Expect:** no errors at all. Every packet arrives, and the RTT column reads about 100ms.

### 5. Add jitter

```sh
ip netns exec a tc qdisc change dev veth-a root netem delay 100ms 50ms distribution normal
```

:white_check_mark: **Expect:** the RTT starts to vary around 100ms. A run of `ip netns exec a ping -c20 10.0.0.2` shows a larger `mdev` in its final `rtt min/avg/max/mdev` line.

### 6. Add loss on top

```sh
ip netns exec a tc qdisc change dev veth-a root netem delay 100ms loss 20%
```

:white_check_mark: **Expect:** sequence numbers go missing while the ping keeps running. It never once says the network is down.

**Why:** this is the dangerous case. Nothing is broken, every health check passes, and the workload is unusable.

### 7. Find where the qdisc lives

```sh
ip netns exec a tc qdisc show
ip netns exec a tc -s qdisc show dev veth-a
```

:white_check_mark: **Expect:** the `netem` qdisc is attached to `veth-a`, an interface *inside the namespace*, not to anything global. The `-s` output shows sent, dropped and overlimits counts.

## Takeaway

> A severed link fails fast and loudly. A delayed or lossy link never errors, and that makes it the more dangerous one.

`netem` is a qdisc on an interface inside a network namespace. That's why the later `NetworkChaos` CR has to name a pod: it is choosing whose namespace to attach a qdisc in. This turns [the chaos catalogue](../../strands/chaos.md#catalogue) from a list of CRDs into a list of Linux primitives.

## Write down

- [ ] The two failure signatures side by side.
- [ ] One line on where `netem` lives.

??? question "Check yourself"
    A client reports no errors, but requests are slow and some retry. Is the link down?

    ??? success "Answer"
        No. A down link fails immediately with an unreachable error. Slow responses and missing packets with no error point to delay or loss, like `netem` added.

## Clean up

```sh
ip netns exec a tc qdisc del dev veth-a root
ip netns del a
ip netns del b
tc qdisc show
```

Confirm no `netem` survives. `tc qdisc show` on the host should list only the `noqueue` or `fq_codel` defaults. Keep the guest up.
