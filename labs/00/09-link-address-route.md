<a id="link-address-route"></a>
# Three things must be true before a ping crosses

!!! abstract "At a glance"
    **You will learn:** a veth pair between two network namespaces carries traffic only when **link**, **address** and **route** are all correct. Each one fails in its own way when you remove it, so you can tell which is missing from the error and one `ip` command.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root.

## Why this matters

Every pod network is built from these three pieces. When a pod can't reach another, the first question is which of the three is missing, and the error message usually tells you. [Lab 3](03-namespaces-are-inodes.md) showed that `ip netns add` keeps a namespace alive with no process in it. Here you use that to wire two namespaces together. [Lab 10](10-a-bridge-for-three.md) scales this up to three, and [lab 12](12-cut-a-link-then-slow-it.md) rebuilds this exact pair to break it.

## Steps

### 1. Create two namespaces

```sh
ip netns add a
ip netns add b
ip netns exec a ip -br addr
```

:white_check_mark: **Expect:** one interface, `lo`, and it is `DOWN`.

### 2. Create a veth pair

```sh
ip link add veth-a type veth peer name veth-b
ip -br link
```

:white_check_mark: **Expect:** both `veth-a` and `veth-b` show up in the host namespace.

### 3. Move each end into its namespace

```sh
ip link set veth-a netns a
ip link set veth-b netns b
ip -br link
```

:white_check_mark: **Expect:** both ends vanish from the host's list.

**Why:** a veth end lives in exactly one namespace.

### 4. Bring everything up

```sh
ip netns exec a ip link set lo up
ip netns exec a ip link set veth-a up
ip netns exec b ip link set lo up
ip netns exec b ip link set veth-b up
```

:white_check_mark: **Expect:** `ip netns exec a ip -br link` shows `veth-a` as `UP`.

### 5. Give each end an address

```sh
ip netns exec a ip addr add 10.0.0.1/24 dev veth-a
ip netns exec b ip addr add 10.0.0.2/24 dev veth-b
ip netns exec a ip route
```

:white_check_mark: **Expect:** `a` now has a connected route for `10.0.0.0/24`. Adding the address created it.

### 6. Ping across

```sh
ip netns exec a ping -c2 10.0.0.2
```

:white_check_mark: **Expect:** two replies.

### 7. Break each of the three, one at a time

Break one, record the exact error, then restore it before you break the next. Use this ping each time:

```sh
ip netns exec a ping -c2 -W1 10.0.0.2
```

**Route.**

```sh
ip netns exec a ip route del 10.0.0.0/24
ip netns exec a ping -c2 -W1 10.0.0.2
ip netns exec a ip route add 10.0.0.0/24 dev veth-a     # restore
```

:white_check_mark: **Expect:** `connect: Network is unreachable`, straight away. No packet is sent.

**Address.**

```sh
ip netns exec a ip addr del 10.0.0.1/24 dev veth-a
ip netns exec a ping -c2 -W1 10.0.0.2
ip netns exec a ip addr add 10.0.0.1/24 dev veth-a      # restore
```

:white_check_mark: **Expect:** also `Network is unreachable` on most kernels.

**Why:** deleting the address deletes its connected route too. That's why you removed the route on its own first: it shows the pure case.

**Link.** Down the *far* end, in `b`, and ping from `a`:

```sh
ip netns exec b ip link set veth-b down
ip netns exec a ping -c2 -W1 10.0.0.2
ip netns exec a ip -br link
ip netns exec a ip route
ip netns exec b ip link set veth-b up                    # restore
```

:white_check_mark: **Expect:**

- `a`'s own end, `veth-a`, reads `LOWERLAYERDOWN`, not `DOWN`.
- `a` still has its route, so the ping is sent. No reply comes back: the pings time out, or report `Destination Host Unreachable` once ARP gives up.

**Why:** a veth pair is one cable. Each end reports on the far side, so `LOWERLAYERDOWN` on one end means someone downed the *other* end.

Now down `a`'s own end and ping again:

```sh
ip netns exec a ip link set veth-a down
ip netns exec a ping -c2 -W1 10.0.0.2
ip netns exec a ip route
ip netns exec a ip link set veth-a up                    # restore
ip netns exec a ip route                                 # the route is back
```

:white_check_mark: **Expect:** `Network is unreachable` straight away, the same as a missing route. Downing an interface removes its connected routes, and bringing it up puts them back. `ip -br link` showing `DOWN` is what tells this case apart.

## Takeaway

> Link up, address, route. Each missing piece has its own error, and you can name it from the error alone.

## Write down

- [ ] The recipe as commands, not prose: link up, address, route. [The checklist](../../phases/00-linux-primitives.md#checklist) asks you to build this in **under 5 minutes with no notes**.
- [ ] The exact error each omission produced.

??? question "Check yourself"
    A ping fails with `Network is unreachable`, instantly. Which of the three is missing, and did any packet leave?

    ??? success "Answer"
        There's no route. It was deleted, or the address was removed (taking its route with it), or the local link is down (which removes its routes too). The kernel refused to send, so no packet left the namespace. `ip -br link` and `ip -br addr` tell you which. A far end that is down looks different: the packet is sent and the ping times out.

## Clean up

```sh
ip netns del a
ip netns del b
ip -br link
```

Deleting a namespace deletes the veth end inside it. Deleting one end of a veth pair deletes the other, so nothing is left. The host's `ip -br link` should show no `veth`. Keep the guest up.
