<a id="add-and-del-that-cnitool-accepts"></a>
# Build artifact 1: `ADD` wires a netns, `DEL` unwires it, and `cnitool` is the judge

!!! abstract "At a glance"
    **You will build:** `build/07-cni-academy/`, a CNI plugin in Go. Its `ADD` creates a veth pair, moves one end into the sandbox netns, addresses it, sets a default route through the node bridge, and returns a spec-conformant result. Its `DEL` removes all of that and is idempotent. Its `CHECK` says whether the wiring it claims is really there. This is **build artifact 1** of the phase's two.

    **Before you start:** no cluster; `pair` is up and idle until [lab 10](10-the-plugin-the-kubelet-calls.md). You need [lab 7](07-what-replaces-stage-1.md)'s harness, already green against the reference `bridge` plugin, [lab 3](03-what-the-runtime-hands-a-plugin.md)'s input contract, and [lab 1](01-the-four-paths-and-what-p0-wired.md)'s table: each entry in its *what a CNI must do* column becomes a function here.

    **Keep it running:** the plugin in `/opt/cni/lab-bin/academy` and the harness conflist. [Lab 9](09-an-ipam-that-does-not-leak.md) drives them forty more times.

## Why this matters

This is the plugin that runs real pods on the worker from [lab 10](10-the-plugin-the-kubelet-calls.md) to the capstone. The harness is its only fast loop, so the gate here is `cnitool`: somebody else's code parsing your result. A gate you have never watched fail is not evidence, so you make it fail on purpose before you let it pass.

## Build

```
build/07-cni-academy/
  cmd/academy/main.go     skel.PluginMainFuncs wiring, version support, and nothing else
  pkg/conf/conf.go        the NetConf struct, its JSON decode, and its defaults
  pkg/wire/bridge.go      the node bridge: create-if-absent, up, gateway address
  pkg/wire/veth.go        the pair, the move into the netns, address, routes
  pkg/wire/result.go      assembling types100.Result from what was actually configured
```

The IPAM half is [lab 9](09-an-ipam-that-does-not-leak.md) and is left out on purpose. For now `ADD` may take its address from a `"testAddress"` field in the config, so the wiring can be finished and judged on its own.

What it must satisfy, as an interface rather than an implementation:

1. **`skel.PluginMainFuncs` with a `skel.CNIFuncs` and a version list.** `ADD`, `DEL`, `CHECK`, `GC` and `STATUS` are dispatched by the library; `GC` and `STATUS` are new in CNI 1.1.0, and a nil entry simply succeeds, so `GC` can wait for lab 9. (The older `skel.PluginMain` is deprecated and has no slot for them.) The version list (`version.All` includes `1.1.0`) is what the config's `cniVersion` is checked against. A plugin that advertises a version it doesn't implement fails in a way that looks like a config error.

2. **The config is read from stdin, once, and never from a file.** A plugin that opens `/etc/cni/net.d` itself behaves differently under `cnitool` and under the runtime, which destroys the only fast loop this artifact has.

3. **The netns is opened for the move and entered once.** Create the pair in the *host* namespace, move one end in, then do all in-namespace work inside a single `ns.WithNetNSPath` closure. The plugin is a fresh process for every call, so a held handle can't leak across pods. The real hazard is a goroutine doing host-side work on a thread still switched into the sandbox; `WithNetNSPath` locks the thread and switches back.

4. **The interface name inside the sandbox comes from `CNI_IFNAME`**, not a constant. It is `eth0` in every Kubernetes call you will see, which is exactly why hard-coding it survives testing and fails the one time it matters.

5. **The result names both interfaces and gives the sandbox one an `ips` entry with a `gateway`,** and that entry's `interface` index points at the sandbox interface. containerd looks for an IP attached to `eth0` in the result. If it finds none, it fails the sandbox with `failed to find network info for sandbox`, even though the network works. [Lab 12](12-a-malformed-result-at-the-cri-seam.md) shows you that from the cluster side.

6. **`DEL` succeeds when there is nothing to delete.** No netns, no veth, no address: exit 0, no output. The spec requires it, and it is the most valuable defensive code in the plugin: it stops a failed `ADD` from wedging a pod in `Terminating` forever.

7. **`CHECK` asserts rather than assumes.** It must look at the sandbox and report a mismatch. That makes it the one command that can catch wiring that only half-worked.

## Gate

[`cnitool` `ADD`/`DEL` against a netns](../../strands/build-mechanics.md#gates), which the strand lists as an objective harness. It is objective because **libcni, not your code, parses the result** into the types for the config's `cniVersion`. A result that isn't valid JSON, or has an address that isn't CIDR notation, is rejected by somebody else's code instead of accepted by your eyes. Know its limit too: libcni doesn't check that a result is *complete*. That check comes later, at the runtime.

## Steps

### 1. Build, install and point the harness at your plugin

The `/opt/cni/lab-bin` directory belongs to root, so build first and install with `sudo`. The conflist uses `cniVersion` `1.1.0` so that `GC` reaches the plugin in [lab 9](09-an-ipam-that-does-not-leak.md); libcni doesn't send `GC` for older versions.

```sh
cd ~/src/k8s-academy/build/07-cni-academy
go build -o academy ./cmd/academy && sudo install -m 755 academy /opt/cni/lab-bin/academy
sudo tee /etc/cni/lab-net.d/10-harness.conflist >/dev/null <<'JSON'
{
  "cniVersion": "1.1.0",
  "name": "harness",
  "plugins": [
    { "type": "academy", "bridge": "br-academy", "subnet": "10.98.0.0/24",
      "gateway": "10.98.0.1", "testAddress": "10.98.0.20/24" }
  ]
}
JSON
```

:white_check_mark: **Expect:** a clean build, and `/opt/cni/lab-bin/academy` beside the reference plugins.

### 2. Run the gate

```sh
sudo -i
export CNI_PATH=/opt/cni/lab-bin NETCONFPATH=/etc/cni/lab-net.d PATH=$PATH:/root/go/bin:/home/zain/go/bin
ip netns add a1
cnitool add harness /var/run/netns/a1 | jq .
ip netns exec a1 ip -br addr show; ip netns exec a1 ip route
ip netns exec a1 ping -c2 10.98.0.1
cnitool check harness /var/run/netns/a1 && echo CHECK-OK
cnitool del harness /var/run/netns/a1
cnitool del harness /var/run/netns/a1 && echo SECOND-DEL-OK
ip netns exec a1 ip -br addr show
```

:white_check_mark: **Expect:** a result shaped like the reference plugin's in [lab 7](07-what-replaces-stage-1.md) (`/tmp/add.json`), `10.98.0.20/24` on `eth0` with a default route via `10.98.0.1`, a working `ping`, `CHECK-OK`, `SECOND-DEL-OK`, and finally only `lo` in `a1`.

### 3. Make the gate fail: a result that isn't JSON

Add a debug `fmt.Println` before the result is printed, rebuild and install as in step 1, and run `cnitool add` on a fresh netns.

:white_check_mark: **Expect:** `cnitool add` fails with a `failed to unmarshal raw result` error. Note the text. Then remove the print and rebuild.

**Why:** stdout *is* the result. Any stray output on it breaks the contract, and this is the most common way a working plugin fails.

### 4. See what the gate does not catch: a result with no `ips`

Make `ADD` return the result with `ips` omitted, rebuild, install, and run `cnitool add`.

:white_check_mark: **Expect:** `cnitool add` **succeeds**. libcni parses the result and doesn't check that it is complete.

**Why:** this is the gap requirement 5 warns about. The same result fails the sandbox at the runtime in [lab 12](12-a-malformed-result-at-the-cri-seam.md); write down that the harness let it through. Restore `ips` before going on.

### 5. Make the wiring fail: skip bringing `eth0` up

Skip the `ip link set eth0 up` step inside the netns, rebuild, install, and run the step 2 gate again.

:white_check_mark: **Expect:** `cnitool add` **succeeds**, because nothing in the result is wrong. `ping` fails. Then `cnitool check` catches it.

**Why:** that asymmetry is the argument for writing `CHECK` at all. Restore the step, rebuild, and run step 2 until it is fully green.

## Takeaway

> `cnitool` judges the result's form; only `CHECK` judges the wiring; and only the runtime judges whether the result is enough to make a pod.

## Write down

- [ ] The `ADD` handler's steps in order, each annotated with the [lab 1](01-the-four-paths-and-what-p0-wired.md) step 1 command it replaces.
- [ ] The two steps with **no** by-hand equivalent, because P0 never needed them: reading a config from stdin, and reporting a result. This mapping is [the checklist's](../../phases/07-networking.md#checklist) 7.2 written artifact.
- [ ] The error text from step 3, and the fact that step 4 passed.

## Clean up

```sh
ip netns del a1; ip link del br-academy 2>/dev/null
ip -br link show | grep -c veth        # must be 0
```

Delete any netns you made for steps 3–5 the same way. **The harness stays** for [lab 9](09-an-ipam-that-does-not-leak.md). `pair` stays up and idle.

??? info "Resource notes"
    A small Go binary; the build is nothing next to [the measured figures](../../strands/build-mechanics.md#measurements). One bridge and one veth pair per run on `forge`.
