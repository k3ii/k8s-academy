<a id="a-second-plugin-in-the-chain"></a>
# Chaining: what the second plugin is handed, and which order `DEL` runs in

!!! abstract "At a glance"
    **You will build:** the harness conflist with `portmap` chained after your plugin, and the captured stdin of that second plugin showing your result arriving as `prevResult`. Plus a recorded answer to the one question a chain raises that a single plugin doesn't: **which order does `DEL` use?**

    **Before you start:** no cluster. This is `forge`, with `pair` left as [lab 12](12-a-malformed-result-at-the-cri-seam.md) restored it. You need [lab 8](08-add-and-del-that-cnitool-accepts.md)'s plugin, [lab 7](07-what-replaces-stage-1.md)'s harness, and [lab 3](03-what-the-runtime-hands-a-plugin.md)'s shim trick, reused here on a plugin you didn't write.

## Why this matters

Every real pod network is a chain: your plugin plus `loopback` on `.131` already is. A chained plugin doesn't rediscover the network; it is told what the previous one did. This lab shows you exactly what it is told, the order things are torn down in, and how a failure late in the chain leaks what came earlier.

## Setup

### 1. Read the conventions for one thing

Read `CONVENTIONS.md` for the difference between a config field and a **capability**. `portMappings` is not in `SPEC.md`. It is a capability the runtime supplies, which is why the conflist declares `capabilities` and the value arrives in `runtimeConfig`, not in the plugin's own config block.

:white_check_mark: **Expect:** one sentence on the difference, in your own words.

### 2. Shim `portmap` and chain it

```sh
sudo -i
export CNI_PATH=/opt/cni/lab-bin NETCONFPATH=/etc/cni/lab-net.d
mv /opt/cni/lab-bin/portmap /opt/cni/lab-bin/portmap.real
cat > /opt/cni/lab-bin/portmap <<'SHIM'
#!/bin/sh
{ echo "=== $(date -Ins) $CNI_COMMAND ==="; } >> /tmp/portmap-in.log
tee -a /tmp/portmap-in.log | /opt/cni/lab-bin/portmap.real
SHIM
chmod +x /opt/cni/lab-bin/portmap
tee /etc/cni/lab-net.d/10-harness.conflist >/dev/null <<'JSON'
{
  "cniVersion": "1.0.0",
  "name": "harness",
  "plugins": [
    { "type": "academy", "bridge": "br-academy",
      "subnet": "10.98.0.0/24", "gateway": "10.98.0.1" },
    { "type": "portmap", "capabilities": { "portMappings": true } }
  ]
}
JSON
```

:white_check_mark: **Expect:** `ls -l /opt/cni/lab-bin/portmap*` shows the executable shim and `portmap.real`.

## Steps

### 1. Run `ADD` and `DEL` through the chain

```sh
ip netns add ch1
ip netns exec ch1 python3 -m http.server 8080 --bind 0.0.0.0 &
export CAP_ARGS='{"portMappings":[{"hostPort":18888,"containerPort":8080,"protocol":"tcp"}]}'
cnitool add harness /var/run/netns/ch1 | jq -c '{ips:.ips,ifs:[.interfaces[].name]}'
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:18888/
iptables -t nat -S | grep -i hostport | head
cnitool del harness /var/run/netns/ch1
curl -s -m2 -o /dev/null -w '%{http_code}\n' http://127.0.0.1:18888/ ; kill %1
```

:white_check_mark: **Expect:**

- the first `curl` prints `200`, while the netns has no idea it is reachable that way;
- the `iptables -t nat` output names `CNI-HOSTPORT-DNAT`;
- the second `curl`, after `del`, prints `000`.

**Why:** `CNI-HOSTPORT-DNAT` is the same kind of DNAT rule [lab 16](16-a-clusterip-followed-to-its-kube-sep.md) reads for a Service, written by a plugin instead of by kube-proxy. It is worth meeting before the `KUBE-` chains.

### 2. Read what `portmap` was handed

The transcript is the artifact:

```sh
grep -v '^===' /tmp/portmap-in.log | jq -c '{prev: (.prevResult|{ips:.ips, ifs:[.interfaces[].name]}), rc: .runtimeConfig}' 2>/dev/null || cat /tmp/portmap-in.log
grep -c '=== .* ADD' /tmp/portmap-in.log; grep -c '=== .* DEL' /tmp/portmap-in.log
```

:white_check_mark: **Expect:** `portmap`'s stdin holds three things:

- its own config block;
- a `runtimeConfig.portMappings` array carrying what `CAP_ARGS` supplied;
- a **`prevResult` that is byte-for-byte the result your plugin returned**.

One `ADD` and one `DEL` block.

**Why:** a chained plugin doesn't rediscover the network. It is told, and it is told by you.

### 3. Work out the `DEL` order

:white_check_mark: **Expect:** an asymmetric answer. `ADD` runs the chain front to back, so each plugin can build on the previous result. `DEL` runs it **back to front**. Confirm it from the timestamps in the transcript and from the state left behind, not from this page.

**Why:** `portmap`'s rules reference the address your plugin allocated, so they have to be removed before the address is freed.

### 4. Make a chained plugin fail

Give `portmap` a mapping it rejects, and watch `cnitool add` fail *after* your plugin has already allocated an address:

```sh
ip netns add ch2
CAP_ARGS='{"portMappings":[{"hostPort":0,"containerPort":8080,"protocol":"tcp"}]}' cnitool add harness /var/run/netns/ch2
ls -1 /var/lib/cni/academy/harness/
```

:white_check_mark: **Expect:** `cnitool add` fails with `plugin type="portmap" failed (add): Invalid host port number: 0`, and the store still holds an address for `ch2`.

**Why:** a failure aborts the whole chain and leaves the earlier plugins' work in place for the runtime to `DEL`. `cnitool` doesn't do that `DEL` for you. This is [lab 9](09-an-ipam-that-does-not-leak.md)'s leak arriving through a completely different door, and the reason `GC` is not optional. `portmap` doesn't bind the host port, so a port that is already in use would *not* make it fail; an invalid number does.

## Takeaway

> In a chain, each plugin is handed the previous plugin's result as `prevResult`; `DEL` runs the chain backwards, and a late failure leaves the early plugins' work behind.

## Write down

- [ ] The three parts of the second plugin's stdin.
- [ ] The two orderings, with the reason for the asymmetry.
- [ ] One line on where in your own `ADD` you would read `prevResult` if `academy` were ever chained *after* something else.

## Clean up

Un-shim, and clear up:

```sh
mv /opt/cni/lab-bin/portmap.real /opt/cni/lab-bin/portmap; rm -f /tmp/portmap-in.log
ip netns del ch1; ip netns del ch2; ip link del br-academy 2>/dev/null
rm -rf /var/lib/cni/academy/harness
iptables -t nat -S | grep -c 'CNI-DN-'      # must be 0
```

The per-container `CNI-DN-*` chains must be gone. The top-level `CNI-HOSTPORT-*` chains stay: `portmap` creates them once and never deletes them.

**Artifact 1 is finished here.** [The checklist's](../../phases/07-networking.md#checklist) two 7.2 items, the plugin and the `ADD`-steps mapping, are both met, and [module 7.3](../../phases/07-networking.md#m7-3) is reading, on the cluster that is still up. **The topology stays.**

??? info "Resource notes"
    Nothing. A netns, a Python process, a few `iptables` rules.
