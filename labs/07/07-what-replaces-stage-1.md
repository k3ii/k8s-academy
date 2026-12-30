<a id="what-replaces-stage-1"></a>
# The fast loop for an artifact that has no stage 1: `cnitool` against a netns you made

!!! abstract "At a glance"
    **You will build:** a working `cnitool` harness on [`forge`](../../strands/lab-topologies.md#build-guest), **proved against the reference `bridge` plugin before your own code exists**, and a written list of the three things this loop can't test, which only [lab 10](10-the-plugin-the-kubelet-calls.md) can.

    **Before you start:** no cluster; `pair` is up and idle, and nothing here touches it. You need [lab 3](03-what-the-runtime-hands-a-plugin.md) for the input contract this harness reproduces, and [lab 1](01-the-four-paths-and-what-p0-wired.md) for the netns it wires into.

    **Keep it running:** the harness (`/opt/cni/lab-bin`, `/etc/cni/lab-net.d` and `cnitool`). [Labs 8](08-add-and-del-that-cnitool-accepts.md), [9](09-an-ipam-that-does-not-leak.md) and [13](13-a-second-plugin-in-the-chain.md) drive it.

## Why this matters

[The artifact table](../../strands/build-mechanics.md#artifact-table) lists both P7 artifacts with no stage 1, for a real reason: you can't wire a netns or attach a tc hook from outside a node. But no stage 1 doesn't mean no fast loop. The other artifacts get an edit/run loop that reaches the live API from outside the cluster. These two get one that reaches a real kernel with no Kubernetes in it: `cnitool` here, `bpftool` and `ip link` at [lab 28](28-a-counter-loaded-attached-read-detached.md). Same seconds-long cycle, and the thing under test is still not a simulation. It works only because `forge` runs the nodes' kernel, which [lab 2](02-the-kernel-both-sides-must-share.md) checked.

## Setup

### 1. Install `cnitool` and build the reference plugins

```sh
ssh zain@10.10.10.125
go install github.com/containernetworking/cni/cnitool@latest
git clone https://github.com/containernetworking/plugins ~/src/cni-plugins
cd ~/src/cni-plugins && ./build_linux.sh && ls bin/
```

:white_check_mark: **Expect:** `~/go/bin/cnitool`, and `bin/` listing `bridge`, `host-local`, `loopback`, `portmap` and the rest.

### 2. Make the harness directories and config

Two directories, kept apart from anything a node uses:

```sh
sudo mkdir -p /opt/cni/lab-bin /etc/cni/lab-net.d
sudo cp ~/src/cni-plugins/bin/{bridge,host-local,loopback,portmap} /opt/cni/lab-bin/
sudo tee /etc/cni/lab-net.d/10-harness.conflist >/dev/null <<'JSON'
{
  "cniVersion": "1.0.0",
  "name": "harness",
  "plugins": [
    { "type": "bridge", "bridge": "br-harness", "isGateway": true,
      "ipam": { "type": "host-local", "subnet": "10.99.0.0/24",
                "routes": [{ "dst": "0.0.0.0/0" }] } }
  ]
}
JSON
```

:white_check_mark: **Expect:** four binaries in `/opt/cni/lab-bin` and one conflist in `/etc/cni/lab-net.d`.

## Steps

### 1. Prove the harness with somebody else's plugin

This order is the whole method. When your own `ADD` fails at [lab 8](08-add-and-del-that-cnitool-accepts.md), the harness must already be known good, or you'll spend an evening debugging a conflist typo as if it were your code:

```sh
sudo -i
export CNI_PATH=/opt/cni/lab-bin NETCONFPATH=/etc/cni/lab-net.d PATH=$PATH:/root/go/bin:/home/zain/go/bin
ip netns add h1
cnitool add harness /var/run/netns/h1 | tee /tmp/add.json
ip netns exec h1 ip -br addr show
ip netns exec h1 ping -c2 10.99.0.1
cnitool check harness /var/run/netns/h1 && echo CHECK-OK
```

:white_check_mark: **Expect:**

- A result JSON with `cniVersion`, an `interfaces` array naming the bridge and both ends of the veth, and an `ips` entry in `10.99.0.0/24`.
- An address inside `h1` that matches it.
- A working `ping` to the gateway, and `CHECK-OK`.

### 2. Delete, twice

```sh
cnitool del harness /var/run/netns/h1
ip netns exec h1 ip -br addr show
cnitool del harness /var/run/netns/h1 && echo SECOND-DEL-OK
```

:white_check_mark: **Expect:** after the first `del`, `h1` has nothing but `lo`. The second `del` exits 0 and prints `SECOND-DEL-OK` and nothing else. The whole add/check/del cycle takes under a second.

**Why:** under a second is what makes this a loop, not a deployment. And `DEL` must be idempotent: [the spec](../../strands/source-reading.md#area-5-networking) requires it, and the runtime calls `DEL` more than once for the same sandbox in normal operation, not only when something has gone wrong.

### 3. Name what this loop can't test

Write down these three. They are the whole content of [lab 10](10-the-plugin-the-kubelet-calls.md), and why stage 2 carries more risk here than in any other phase:

1. **Discovery.** You tell `cnitool` which network to use by name. containerd isn't told: it loads the *lexically first* config file in `/etc/cni/net.d`. Get that order wrong and your plugin is installed, correct, and never called.
2. **Invocation.** `cnitool` invents the container id (`cnitool-` plus a hash of the netns path) and takes `CNI_ARGS` from your environment. The runtime builds both from the sandbox, as [lab 3](03-what-the-runtime-hands-a-plugin.md) captured, and passes `CNI_CONTAINERID` values your IPAM has never seen.
3. **The CRI seam.** Nothing here can produce a runtime that rejects a sandbox. That failure has its own lab ([12](12-a-malformed-result-at-the-cri-seam.md)) because the harness can't reach it.

:white_check_mark: **Expect:** three lines in your notes, each naming the lab that covers it.

## Takeaway

> No stage 1 doesn't mean no fast loop. `cnitool` against a netns is a real kernel with no Kubernetes, in under a second, and it can't test discovery, invocation or the CRI seam.

## Write down

- [ ] The three things this loop doesn't test (step 3).
- [ ] The reference plugin's result in `/tmp/add.json`. [Lab 8](08-add-and-del-that-cnitool-accepts.md) compares your plugin's result against its shape.

## Clean up

Remove the netns, and only the netns. **The harness stays** for labs 8, 9 and 13:

```sh
ip netns del h1
ip link del br-harness 2>/dev/null; ip -br link show | grep -c veth
```

The last count must be `0`. A veth pair leaked by a failed `DEL` is the most common way this harness starts lying to you. `pair` stays up and idle.

??? info "Resource notes"
    The reference plugins build in seconds and are a few MiB of binaries; `cnitool` is smaller. That is nowhere near [the 564 MiB the strand measured](../../strands/build-mechanics.md#measurements) for a controller-runtime link, which is why **`forge` needs no resize this phase**.
