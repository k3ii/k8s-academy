<a id="what-the-runtime-hands-a-plugin"></a>
# Capture the exact env vars and stdin JSON the runtime gives a plugin, from a real pod creation

!!! abstract "At a glance"
    **You will build:** one captured `ADD` call: the six `CNI_*` environment variables and the network config JSON, taken **from a live pod creation on `.131`**, not read out of `SPEC.md`. It is the input contract for [the plugin you write](08-add-and-del-that-cnitool-accepts.md). With it on disk, that plugin's first run is a test, not a guess.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), up since [lab 2](02-the-kernel-both-sides-must-share.md). All the node work happens on the **worker `.131`**. The control plane is left alone, so one node always has known-good pod networking. Keep `SPEC.md` open beside you as the thing being confirmed.

## Why this matters

[Module 7.1](../../phases/07-networking.md#m7-1) asks what the runtime hands a plugin on stdin. Here the answer comes from the wire. You wrap the installed plugin in a shim that logs its inputs, so the pod still gets a network and you get a transcript. [Lab 8](08-add-and-del-that-cnitool-accepts.md) builds against this transcript, and [lab 13](13-a-second-plugin-in-the-chain.md) reuses the shim trick.

## Setup

### 1. Read what is installed

[The topologies strand says](../../strands/lab-topologies.md#unverified) nothing in it has been measured, so read the CNI that `just play` left off the node:

```sh
ssh zain@10.10.10.131 'ls -l /etc/cni/net.d/ /opt/cni/bin/ ; sudo cat /etc/cni/net.d/*'
```

:white_check_mark: **Expect:** a conflist (Flannel's) and a directory of plugin binaries. Record the conflist's filename, its `cniVersion`, and the `type` of the **first** plugin in its `plugins` array. That first `type` is the binary you wrap next.

## Steps

### 1. Put a shim in front of the first plugin

Replace the binary with a script that records its inputs and then runs the real one:

```sh
ssh zain@10.10.10.131
sudo -i
P=/opt/cni/bin/<the first plugin type>
mv $P $P.real
cat > $P <<'SHIM'
#!/bin/sh
L=/var/log/cni-shim.log
{ echo "=== $(date -Ins) ==="; env | grep ^CNI_ | sort; echo "--- stdin ---"; } >> $L
tee -a $L | $0.real
SHIM
chmod +x $P
```

:white_check_mark: **Expect:** `ls -l /opt/cni/bin/` shows your script and the `.real` binary beside it.

**Why:** the pipeline's exit status and stdout are the real plugin's, so the runtime can't tell the shim is there.

### 2. Create one pod on the worker

From wherever you run `kubectl`:

```sh
kubectl create ns cnispec
kubectl -n cnispec run probe --image=registry.k8s.io/pause:3.10 --overrides='{"spec":{"nodeName":"<worker node name>"}}'
kubectl -n cnispec get pod probe -o wide
```

:white_check_mark: **Expect:** the pod `Running` on the worker, with a pod IP.

### 3. Read the transcript

```sh
ssh zain@10.10.10.131 'sudo cat /var/log/cni-shim.log'
```

:white_check_mark: **Expect:** one `ADD` block with:

- `CNI_COMMAND=ADD`.
- `CNI_CONTAINERID`: the **sandbox** id, not a container id.
- `CNI_NETNS`: a path under `/var/run/netns/` (containerd names it `cni-…`).
- `CNI_IFNAME=eth0`.
- `CNI_ARGS`: `IgnoreUnknown=1`, `K8S_POD_NAMESPACE`, `K8S_POD_NAME`, `K8S_POD_INFRA_CONTAINER_ID` and `K8S_POD_UID`.
- `CNI_PATH`: the plugin directory.
- On stdin: the conflist's first plugin object, with the list's `name` and `cniVersion` added. **Not the whole conflist.** The runtime splits the list and calls each plugin with its own config.

**Why `CNI_ARGS` is the surprise:** nothing in `SPEC.md` requires those keys. They are a convention Kubernetes runtimes add, which is what [`CONVENTIONS.md`](../../strands/source-reading.md#area-5-networking) describes. A plugin that parses them is a Kubernetes plugin; one that ignores them is a CNI plugin. [Yours](08-add-and-del-that-cnitool-accepts.md) is the second kind, and [lab 10](10-the-plugin-the-kubelet-calls.md) is where that choice shows.

### 4. Capture the delete half

The half people forget exists:

```sh
kubectl -n cnispec delete pod probe --wait=true
ssh zain@10.10.10.131 'sudo grep -c "CNI_COMMAND=DEL" /var/log/cni-shim.log'
```

:white_check_mark: **Expect:** a count of at least `1`, with the same `CNI_CONTAINERID` as the `ADD`.

## Takeaway

> The runtime hands a plugin six environment variables and one plugin's config on stdin. The `K8S_*` keys are a Kubernetes convention, not part of the spec.

## Write down

- [ ] The captured `ADD` block, verbatim.
- [ ] Beside it, the three result fields the runtime cares about (`cniVersion`, `interfaces`, `ips`), from `SPEC.md`'s result section. You produce them yourself in [lab 8](08-add-and-del-that-cnitool-accepts.md).
- [ ] One line: **which of `CNI_CONTAINERID` and `CNI_NETNS` your IPAM must be keyed on**, and why the other is wrong.

??? question "Check yourself"
    Why can't the IPAM key on `CNI_NETNS`?

    ??? success "Answer"
        By the time `DEL` runs, the netns may already be gone, and a path can be reused by a later sandbox. `CNI_CONTAINERID` is stable for the sandbox's whole life and is always passed to `DEL`.

## Clean up

Put the real binary back **before anything else**. A shim left in place makes [lab 10](10-the-plugin-the-kubelet-calls.md)'s failures unreadable:

```sh
ssh zain@10.10.10.131 'sudo mv /opt/cni/bin/<type>.real /opt/cni/bin/<type>; sudo rm -f /var/log/cni-shim.log'
kubectl delete ns cnispec
kubectl get ns cnispec     # NotFound once the namespace is gone
```

**The topology stays.** [Lab 4](04-eleven-kilobytes-of-endpointslice.md) is the next user of this cluster.

??? info "Resource notes"
    One `pause` pod and a log file. No change to the 6.5GB the phase opened at.
