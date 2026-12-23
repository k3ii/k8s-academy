<a id="a-bridge-for-three"></a>
# A bridge is what replaces N² cables

!!! abstract "At a glance"
    **You will learn:** connecting three namespaces pairwise needs three veth pairs and three subnets. Connecting them through one bridge needs three veth pairs, one subnet and no per-pair configuration. That difference is why every CNI puts a bridge on the node.

    **You will build:** a bridge `br0` at `10.0.0.1/24` with three namespaces, `a`, `b` and `c`, attached to it.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, you are root, and you can build a veth pair from [lab 9](09-link-address-route.md).

## Why this matters

Lab 9 connected two namespaces with one cable. That doesn't scale: every new namespace needs a cable to every other one. A bridge is a virtual switch. Each namespace plugs into it once, and the bridge learns where everyone is. This is the shape of a node in a pod network: a bridge per node, a veth per pod, one subnet per node.

## Steps

### 1. Feel the problem first

Sketch, but don't build, a pairwise connection of three namespaces. Count the veth pairs, the addresses per namespace and the routes. Do the same for four, then for ten.

:white_check_mark: **Expect:** two numbers written down before you continue. They grow fast.

### 2. Create the bridge

```sh
ip link add br0 type bridge
ip link set br0 up
ip addr add 10.0.0.1/24 dev br0
```

:white_check_mark: **Expect:** `ip -br addr show br0` shows `10.0.0.1/24`.

### 3. Plug in three namespaces

For each of `a`, `b` and `c`: create a veth pair, move one end into the namespace, attach the host end to `br0`, and bring every end and every `lo` up.

```sh
for n in a b c; do
  ip netns add $n
  ip link add veth-$n type veth peer name eth0 netns $n
  ip link set veth-$n master br0
  ip link set veth-$n up
  ip netns exec $n ip link set lo up
  ip netns exec $n ip link set eth0 up
done
bridge link
ip -br link show master br0
```

:white_check_mark: **Expect:** `bridge link` and `ip -br link show master br0` list `veth-a`, `veth-b` and `veth-c`.

### 4. Address the namespace ends

One subnet, one address each:

```sh
ip netns exec a ip addr add 10.0.0.11/24 dev eth0
ip netns exec b ip addr add 10.0.0.12/24 dev eth0
ip netns exec c ip addr add 10.0.0.13/24 dev eth0
```

:white_check_mark: **Expect:** no errors. You added no routes.

### 5. Ping between all three, then the bridge

```sh
ip netns exec a ping -c2 10.0.0.13
ip netns exec b ping -c2 10.0.0.11
ip netns exec c ping -c2 10.0.0.12
ip netns exec a ping -c2 10.0.0.1
```

:white_check_mark: **Expect:** every ping works, with no routes beyond the connected `/24`.

**Why:** all three are on one L2 segment, and the bridge learns MACs from the traffic it forwards. Pinging `10.0.0.1` works because the bridge has an address. That makes the host a fourth participant, which is exactly the node's role in a pod network.

### 6. Read the learned MAC table

```sh
bridge fdb show br br0
```

:white_check_mark: **Expect:** one learned entry per namespace end, plus the permanent local entries.

### 7. Take one end down and watch its entry go

```sh
ip netns exec c ip link set eth0 down
bridge fdb show br br0
```

:white_check_mark: **Expect:** the learned entry for `c` is gone straight away. It doesn't wait to age out.

**Why:** with `c`'s end down, the bridge port `veth-c` loses carrier and is disabled, and the bridge flushes every entry it learned on that port. Ageing (300 seconds by default) only removes entries for MACs that go quiet on a port that stays up.

## Takeaway

> A bridge per node, a veth per pod, one subnet per node.

That's what [Phase 7](../../phases/07-networking.md) will call a CNI plugin doing its job.

## Write down

- [ ] The two counts from step 1.
- [ ] One sentence naming what the bridge replaces.
- [ ] The takeaway mapping above.

??? question "Check yourself"
    You add a fourth namespace, `d`, at `10.0.0.14/24`. What do you have to change on `a`, `b` and `c`?

    ??? success "Answer"
        Nothing. `d` plugs into `br0` with one veth pair, and the others reach it through the connected `/24`. With pairwise cables you'd need three new pairs and new addresses on every side.

## Clean up

```sh
ip netns del a
ip netns del b
ip netns del c
ip link del br0
ip -br link
```

`ip -br link` should show no `veth` and no `br0`. Keep the guest up for [lab 11](11-masquerade-out.md), which rebuilds this.
