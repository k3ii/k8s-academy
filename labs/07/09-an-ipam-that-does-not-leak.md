<a id="an-ipam-that-does-not-leak"></a>
# An address allocator, and the leak you can only produce by killing it mid-`ADD`

!!! abstract "At a glance"
    **You will build:** `pkg/ipam/` in the plugin: a file-backed allocator under `/var/lib/cni/academy/<network>/`, with one file per address, named for the address and holding the container id that owns it. And **three recorded results**: forty clean cycles that leave an empty store, an exhausted subnet that fails as a CNI error and not a panic, and a deliberately leaked address recovered by `GC`.

    **Before you start:** no cluster; `forge` and the [harness](07-what-replaces-stage-1.md). You need [lab 8](08-add-and-del-that-cnitool-accepts.md)'s plugin, which still takes its address from `testAddress`, and its conflist at `cniVersion` `1.1.0`.

    **Keep it running:** the plugin and the harness. After this lab, artifact 1 is ready for a kubelet to call in [lab 10](10-the-plugin-the-kubelet-calls.md).

## Why this matters

An allocator that hands out addresses is easy. One that gets them all back is the work, because sandboxes die badly: the runtime restarts mid-`ADD`, the netns is gone before `DEL`, a `DEL` never comes. This lab removes `testAddress`, and is the last thing artifact 1 needs before a kubelet can call it. Its main finding is why CNI 1.1 added `GC`.

## Build

What the allocator must satisfy:

1. **The file name is the address; the contents are the holder.** That is the reference `host-local` design. Copy it rather than improve on it: the file system gives you mutual exclusion. `O_CREAT|O_EXCL` either wins the address or fails, with no lock file and no daemon.

2. **`DEL` frees by container id, not by address.** `DEL` gets `CNI_CONTAINERID` and a netns that may already be gone, and you can't read an address out of a namespace that no longer exists. An allocator that can only free by address leaks every time a sandbox dies badly, which is most of the times that matter.

3. **`.1` of the subnet is the gateway and is never allocatable,** and neither are the network and broadcast addresses. Getting this wrong gives a pod that can't reach its own gateway, one time in 253.

4. **Exhaustion returns a `types.Error` with a code,** not a nil pointer dereference. The runtime prints your error text into the pod's events, and that text is the only diagnostic anyone will have.

5. **`GC` releases every address whose holder is not in the valid list.** The list arrives in the stdin config as `cni.dev/valid-attachments`; `GC` gets no container id. `cnitool gc` sends no list at all, so treat a missing key as an empty list. This is the CNI 1.1 command for exactly the failure in step 5, and it is about four lines once `DEL` frees by holder.

## Steps

### 1. Install the allocator and drop `testAddress`

Rebuild and install as in lab 8, then remove the hard-coded address from the conflist:

```sh
cd ~/src/k8s-academy/build/07-cni-academy
go build -o academy ./cmd/academy && sudo install -m 755 academy /opt/cni/lab-bin/academy
sudo sed -i 's/, *"testAddress": *"[^"]*"//' /etc/cni/lab-net.d/10-harness.conflist
cat /etc/cni/lab-net.d/10-harness.conflist
```

:white_check_mark: **Expect:** a clean build, and a conflist with `"cniVersion": "1.1.0"`, `subnet` and `gateway`, and no `testAddress`.

### 2. Run forty cycles

The store must be empty at the end, which says more than "it works". From a second session on `forge`, watch the store and the veth count while it runs:

```sh
watch -n1 'ls -1 /var/lib/cni/academy/harness/ | wc -l; ip -br link show | grep -c veth'
```

Then, in the first session:

```sh
sudo -i
export CNI_PATH=/opt/cni/lab-bin NETCONFPATH=/etc/cni/lab-net.d PATH=$PATH:/root/go/bin:/home/zain/go/bin
for i in $(seq 1 40); do
  ip netns add c$i
  cnitool add harness /var/run/netns/c$i >/dev/null || echo "ADD failed at $i"
  cnitool del harness /var/run/netns/c$i   || echo "DEL failed at $i"
  ip netns del c$i
done
ls -1 /var/lib/cni/academy/harness/ | wc -l
```

:white_check_mark: **Expect:** no failure lines, and `0`. In the watch, both numbers move between 0 and 1 and end at 0.

:warning: **If a number in the watch only climbs,** that is the leak, found before the forty cycles finish.

### 3. Exhaust a `/29`

Point the config at a `/29`. That is six host addresses, and with `.1` kept for the gateway, **five** allocatable ones. Ask for seven:

```sh
sudo sed -i 's#10.98.0.0/24#10.98.1.0/29#; s#10.98.0.1#10.98.1.1#' /etc/cni/lab-net.d/10-harness.conflist
for i in $(seq 1 7); do
  ip netns add x$i
  cnitool add harness /var/run/netns/x$i >/dev/null 2>/tmp/err$i || echo "$i: $(cat /tmp/err$i)"
done
ls -1 /var/lib/cni/academy/harness/
```

:white_check_mark: **Expect:** five successes, then `6:` and `7:` lines printing your error text, and exactly five files on disk, `10.98.1.2` to `10.98.1.6`.

**Why:** an exhausted allocator must not leave a sixth file half-written.

### 4. Free the `/29`

Step 5 needs room in the subnet, and `GC` would otherwise also tear down these five:

```sh
for i in $(seq 1 7); do cnitool del harness /var/run/netns/x$i; ip netns del x$i; done
ls -1 /var/lib/cni/academy/harness/ | wc -l
```

:white_check_mark: **Expect:** `0`. The `DEL`s for `x6` and `x7`, whose `ADD` failed, exit 0 too (requirement 6 from lab 8).

### 5. Leak an address, then recover it with `GC`

Kill `cnitool` (standing in for the runtime) mid-`ADD`. That is what a runtime or kubelet restart during sandbox creation looks like from the plugin's side. The plugin process isn't killed; it finishes and reserves the address, but nobody records the result. Then delete the netns, as the restarted runtime would for a sandbox it no longer knows:

```sh
ip netns add leak1
cnitool add harness /var/run/netns/leak1 & sleep 0.05; kill -9 %1
ip netns del leak1
ls -1 /var/lib/cni/academy/harness/          # one file, held by a container nobody will ever DEL
cnitool gc harness /var/run/netns/leak1      # GC with no valid list; cnitool requires the netns argument, GC ignores it
ls -1 /var/lib/cni/academy/harness/
```

:white_check_mark: **Expect:** one leaked file before `gc`, and an empty store after it.

:warning: **If `kill` says the job has already finished,** `cnitool` beat the kill and cached the result, so `gc` frees the address with a `DEL` from that cache, not with your `GC`. Run the step again with a shorter `sleep`.

**Why:** nothing will ever call `DEL` for a sandbox the runtime has forgotten. Only a sweep against the runtime's list of live sandboxes finds it, and that is `GC`.

### 6. Decide the order inside `ADD`

The order inside `ADD` decides how bad step 5's failure is. Reserve-then-wire leaks an address when the wiring fails. Wire-then-reserve leaks a *veth pair*, which is worse: a leaked address is one file, but a leaked veth is a name collision that makes the next `ADD` for that container fail too.

:white_check_mark: **Expect:** a written note of which order your plugin uses, and what that order costs. No order leaks nothing, which is why `GC` is in the spec.

## Takeaway

> Free by holder, not by address. And when the holder itself is forgotten, only `GC` can find the leak.

## Write down

- [ ] The three results: forty cycles to `0`, five files on a `/29`, a leak recovered by `GC`.
- [ ] Your reserve/wire order and its cost.
- [ ] The `file:line` of your `DEL` where it frees by container id. That is the line to point a reviewer at first.

## Clean up

Restore the `/24`, and clear the store so [lab 10](10-the-plugin-the-kubelet-calls.md) starts from a known state:

```sh
sudo sed -i 's#10.98.1.0/29#10.98.0.0/24#; s#10.98.1.1#10.98.0.1#' /etc/cni/lab-net.d/10-harness.conflist
for i in $(seq 1 7); do ip netns del x$i 2>/dev/null; done; ip netns del leak1 2>/dev/null
rm -rf /var/lib/cni/academy/harness; ip link del br-academy 2>/dev/null
ip netns list; ip -br link show | grep -c veth
```

`ip netns list` prints nothing and the veth count is `0`. **The topology stays**, and is about to be used for the first time since [lab 6](06-the-api-that-is-being-deleted.md).

??? info "Resource notes"
    Nothing measurable. The `/29` is a config edit, not an allocation.
