<a id="two-nodes-two-pod-cidrs-no-route"></a>
# The row of the table with no P0 exercise: make cross-node pod traffic work, and name what you just implemented

!!! abstract "At a glance"
    **You will build:** cross-node pod-to-pod connectivity and pod egress, both made to work by hand on top of your plugin. **Each command is labelled with the mechanism a real CNI would use instead.** This is the fourth row of [lab 1](01-the-four-paths-and-what-p0-wired.md)'s table, the one P0 could not build because it needs two machines.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, with `.131` on your CNI and `.130` on Flannel. You need [lab 10](10-the-plugin-the-kubelet-calls.md) and the state it left running. The method is [P0's link/address/route triple](../00/09-link-address-route.md), and part 3 is [P0's one NAT rule](../00/11-masquerade-out.md). Neither is re-taught.

    **Keep it running:** everything. [Lab 12](12-a-malformed-result-at-the-cri-seam.md) breaks the plugin on top of this working state.

## Why this matters

A plugin that wires a perfect veth gives you a network that works on one node. Getting between nodes is routing, forwarding and NAT, and none of it is in the `ADD` you wrote. Doing it by hand shows you what a CNI agent does on every node, and why it has to keep doing it.

## Steps

### 1. Establish the failure in both directions

They are two different failures. Treat them as one and an afternoon disappears.

```sh
kubectl -n mynet get pods -o wide          # your pods, on .131
kubectl -n kube-system get pods -o wide | grep <a non-hostNetwork pod on .130>
kubectl -n mynet exec deploy/web -- ping -c2 -W2 <a pod IP on .130>
ssh zain@10.10.10.130 'ping -c2 -W2 <one of your pod IPs>'
ssh zain@10.10.10.130 'ip route get <one of your pod IPs>'
```

:white_check_mark: **Expect:** both pings fail the same way, silently: 100% packet loss, no error. `ip route get` on `.130` shows the packet leaving **via the default gateway**.

**Why:** the same symptom has two different causes, so you can't tell them apart from the error text. Diagnose by route.

- **From the pod outward:** the request gets there, because Flannel on `.131` still routes `.130`'s pod CIDR over VXLAN. The reply is addressed to `10.98.0.x`, which `.130` has never heard of, so it goes to the default gateway and is lost.
- **From the node inward:** `.130` has a default route, so it never says `Network is unreachable`. It hands the packet to the gateway, which doesn't know `10.98.0.0/24` either.

### 2. Work the triple on both nodes

Record which of link, address and route is missing in each direction:

```sh
ssh zain@10.10.10.130 'ip route | grep -v ^default'
ssh zain@10.10.10.131 'ip route | grep -v ^default'
ssh zain@10.10.10.131 'sysctl net.ipv4.ip_forward; sudo iptables -S FORWARD | head'
```

:white_check_mark: **Expect:**

- `.130` has routes for its own pod CIDR and Flannel's (`flannel.1`), and none for `10.98.0.0/24`;
- `.131` has `10.98.0.0/24` on `br-academy`, and Flannel's route to `.130`'s pod CIDR;
- `net.ipv4.ip_forward = 1` already, and the first `FORWARD` line is the chain's policy (`-P FORWARD ACCEPT` or `DROP`).

**Why:** `ip_forward` is already `1` because kubeadm's preflight check refuses to set up a node without it. On a node nobody prepared, a plugin that wires a perfect veth and never checks `ip_forward` gives a pod network that works on one node and silently doesn't route.

### 3. Add exactly what is missing, one command at a time

Re-test both pings after each command, so every line of your write-up has an observation attached:

```sh
ssh zain@10.10.10.130 "sudo ip route add 10.98.0.0/24 via 10.10.10.131"
ssh zain@10.10.10.131 "sudo sysctl -w net.ipv4.ip_forward=1"
ssh zain@10.10.10.131 "sudo iptables -I FORWARD 1 -i br-academy -j ACCEPT; sudo iptables -I FORWARD 1 -o br-academy -j ACCEPT"
```

If the worker's own routing table has no path to the control plane's pod CIDR:

```sh
ssh zain@10.10.10.131 "sudo ip route add <the .130 pod CIDR> via 10.10.10.130"
```

:white_check_mark: **Expect:** both pings work after the route on `.130`, provided the `FORWARD` policy is `ACCEPT`. If the policy is `DROP`, they start working only on the `FORWARD` rules. Write down which command fixed which direction.

**Why:** the packet arrives at `.131` addressed to something that is not `.131`, so the node has to agree to forward it. That takes `ip_forward` and a `FORWARD` chain that lets it through.

### 4. Make egress work

A pod that can reach another pod still can't reach the internet, for the reason [P0 lab 11](../00/11-masquerade-out.md) established: the existing `MASQUERADE` rule matches a source CIDR that is not yours.

```sh
kubectl -n mynet exec deploy/web -- ping -c2 -W2 1.1.1.1
ssh zain@10.10.10.131 'sudo iptables -t nat -S POSTROUTING'
ssh zain@10.10.10.131 "sudo iptables -t nat -A POSTROUTING -s 10.98.0.0/24 ! -d 10.98.0.0/24 -j MASQUERADE"
kubectl -n mynet exec deploy/web -- ping -c2 -W2 1.1.1.1
```

:white_check_mark: **Expect:** the first `ping` fails with **a reply that never comes**, not an error. The second works, starting on the exact command that added the NAT rule.

## Takeaway

> Everything in step 3 is unpersisted and none of it survives a reboot. An agent that reasserts it on every start is not defensive programming; it is the requirement.

## Write down

- [ ] The completed table, with a mechanism name next to each command:

| What you typed | What a real CNI does instead |
|---|---|
| `ip route add <peer cidr> via <peer node>` | **host-gw**: the same route, programmed on every node by an agent watching `node.spec.podCIDR` |
| — | **overlay**: VXLAN or Geneve, when the nodes are not on one L2 segment and cannot route to each other at all |
| — | **BGP**: the route advertised to the physical network, so the fabric knows the pod CIDRs |
| `sysctl`, `iptables -I FORWARD` | node configuration the agent asserts on every start, because something else will change it |
| `iptables -t nat -A POSTROUTING … MASQUERADE` | the same rule, or a `portmap`/`bandwidth`-style chained plugin, or [an eBPF program](28-a-counter-loaded-attached-read-detached.md) |

- [ ] [The checklist's](../../phases/07-networking.md#checklist) 7.2 artifact, if you haven't yet: the `ADD` handler's steps mapped one-to-one to the commands you typed by hand, now including the step 3 commands your plugin **does not** run and a real one would.

??? question "Check yourself"
    Which of the two rows with no command would you need if `pair`'s two guests were not on the same bridge, and which mechanism does the stock CNI on this cluster actually use?

    ??? success "Answer"
        Overlay. Flannel's default backend on this cluster is VXLAN (`flannel.1`), which is an overlay.

## Clean up

Leave everything. [Lab 12](12-a-malformed-result-at-the-cri-seam.md) breaks the plugin on top of this working state, which is the only way its failure is legible. **The topology stays.**

Write the undo down beside [lab 10's](10-the-plugin-the-kubelet-calls.md). These commands are the other half of it, and none of them survives a reboot.

??? info "Resource notes"
    Routes and rules. Nothing measurable.
