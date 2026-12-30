<a id="the-plugin-the-kubelet-calls"></a>
# Stage 2: real pods on the worker, addressed by your allocator

!!! abstract "At a glance"
    **You will build:** the worker `.131` running **your** plugin. That means `/opt/cni/bin/academy` installed, a conflist that wins the kubelet's discovery order, and `kubectl get pods -o wide` showing pods on that node with addresses from your subnet, while the control plane's pods keep the addresses Flannel gave them. Two nodes, two networks, on purpose.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [lab 8](08-add-and-del-that-cnitool-accepts.md) and [lab 9](09-an-ipam-that-does-not-leak.md), both gated. Don't arrive with an ungated plugin: a bug `cnitool` would catch costs ten seconds there and a node full of `ContainerCreating` pods here. **The control plane's networking is not touched.** Whatever happens to `.131`, one node always has a known-good pod network.

    **Keep it running:** the plugin, the `mynet` namespace and its three pods. [Lab 11](11-two-nodes-two-pod-cidrs-no-route.md) needs exactly this state, and [lab 12](12-a-malformed-result-at-the-cri-seam.md) breaks it afterwards.

## Why this matters

[Lab 7](07-what-replaces-stage-1.md) named three things the `cnitool` harness cannot test: discovery, invocation by a real runtime, and the CRI seam. This lab is where they get tested. The control plane stays on Flannel, so a cross-node failure in [lab 11](11-two-nodes-two-pod-cidrs-no-route.md) is a comparison, not an outage.

## Setup

### 1. Read the two facts the install depends on

```sh
kubectl get nodes -o custom-columns='NAME:.metadata.name,CIDR:.spec.podCIDR,IP:.status.addresses[0].address'
ssh zain@10.10.10.131 'ls -1 /etc/cni/net.d/'
```

:white_check_mark: **Expect:**

- each node with a `podCIDR` (Flannel needs one per node), and
- one file in `/etc/cni/net.d/`, Flannel's `10-flannel.conflist`. That is the name your conflist has to sort before.

**Why:** a real CNI implements the `podCIDR` the control plane published. Here you can't: Flannel is still running on `.131`, and `.130` already routes the worker's `podCIDR` over Flannel's VXLAN. So use `10.98.0.0/24`, and write down that you have taken over an address space nothing else knows about. [Lab 11](11-two-nodes-two-pod-cidrs-no-route.md) makes you pay for that.

## Steps

### 1. Build and install the binary

```sh
cd ~/src/k8s-academy/build/07-cni-academy
GOOS=linux GOARCH=amd64 go build -o /tmp/academy ./cmd/academy
scp /tmp/academy zain@10.10.10.131:/tmp/academy
ssh zain@10.10.10.131 'sudo install -m0755 /tmp/academy /opt/cni/bin/academy'
```

:white_check_mark: **Expect:** `ssh zain@10.10.10.131 'ls -l /opt/cni/bin/academy'` shows the binary with mode `-rwxr-xr-x`.

### 2. Write a conflist named to win

```sh
ssh zain@10.10.10.131 'sudo tee /etc/cni/net.d/05-academy.conflist >/dev/null' <<'JSON'
{
  "cniVersion": "1.0.0",
  "name": "academy",
  "plugins": [
    { "type": "academy", "bridge": "br-academy",
      "subnet": "10.98.0.0/24", "gateway": "10.98.0.1" },
    { "type": "loopback" }
  ]
}
JSON
ssh zain@10.10.10.131 'sudo cp /opt/cni/lab-bin/loopback /opt/cni/bin/ 2>/dev/null; ls -1 /etc/cni/net.d/'
```

:white_check_mark: **Expect:** `05-academy.conflist` listed above `10-flannel.conflist`.

**Why:** the runtime loads the **lexically first** file in `/etc/cni/net.d`. `05` beats `10`, so new sandboxes on `.131` use your plugin.

### 3. Give the kubelet pods to create

```sh
kubectl create ns mynet
kubectl -n mynet create deployment web --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --replicas=3 -- /agnhost netexec --http-port=8080
kubectl -n mynet get pods -o wide -w
```

:white_check_mark: **Expect:** three `web` pods `Running` on the worker, with addresses in `10.98.0.0/24`.

### 4. Check the node side

```sh
kubectl get pods -A -o wide | awk '{print $1, $2, $7, $8}' | sort -k4
ssh zain@10.10.10.131 'ip -br addr show br-academy; ls -1 /var/lib/cni/academy/academy/; sudo ip netns list | head'
```

:white_check_mark: **Expect:**

- the three `agnhost` pods in your subnet, and the control plane's pods still in Flannel's range;
- a `br-academy` bridge that did not exist before the first `ADD`;
- one file per pod in your store.

### 5. Test pod-to-pod on the same node

```sh
kubectl -n mynet exec deploy/web -- curl -s -m3 -o /dev/null -w '%{http_code}\n' http://<another pod IP>:8080/
```

:white_check_mark: **Expect:** `200`, straight away.

**Why:** exactly one thing should be broken, and it isn't in your plugin. Nothing on the control-plane node can reach these pods, and they can reach nothing there. That is a routing fact, not a bug, and it is [lab 11](11-two-nodes-two-pod-cidrs-no-route.md).

### 6. Produce one of the three failure modes on purpose

These are the failures the harness could not reach. Produce at least one before you move on, then put things back:

| Provoke it | What the kubelet shows |
|---|---|
| rename the conflist to `99-academy.conflist` and delete a pod | the new pod gets a Flannel address again. Your plugin is installed, correct, and never called. |
| omit `ips` from the result (the [lab 8](08-add-and-del-that-cnitool-accepts.md) variant) | `ContainerCreating`, and a `FailedCreatePodSandBox` event ending `failed to find network info for sandbox "<id>"`. containerd refuses a sandbox whose `eth0` has no address, so the pod never gets as far as `Running`. |
| leave the binary at mode `0644` | `ContainerCreating`, and a `FailedCreatePodSandBox` event naming the exec failure (`permission denied`) |

:white_check_mark: **Expect:** the symptom in the right-hand column, and the pods back to `Running` with your addresses once you undo the change and delete them again.

**Why:** the middle row is containerd's own check, not the spec's. After a successful `ADD`, containerd looks for an IP on `eth0` in the result and fails the sandbox if there is none. You meet the same error again in [lab 12](12-a-malformed-result-at-the-cri-seam.md).

## Verify from outside

The control plane has no route to your subnet. Reach the pods by the one path that doesn't need one:

```sh
kubectl -n mynet port-forward deploy/web 18080:8080 &
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:18080/
kill %1
```

:white_check_mark: **Expect:** `200`, while `ping` to the same pod from `.130` fails.

**Why:** `port-forward` goes through the API server and the kubelet on the node, not through the pod network. That is why "I can reach it with `port-forward`" is never evidence that pod networking is healthy.

## Takeaway

> The kubelet never chooses a plugin; the runtime uses the lexically first conflist in `/etc/cni/net.d`, so a correct plugin with the wrong file name does nothing.

## Write down

- [ ] The discovery-order fact, as a sentence you could hand to someone debugging a plugin that "does nothing".
- [ ] The three failure modes, with the symptom each one produces at the API.
- [ ] That [the checklist's](../../phases/07-networking.md#checklist) *real pods get a `ping`-able network from your CNI plugin* is only met within one node here. It is met fully at the end of [lab 11](11-two-nodes-two-pod-cidrs-no-route.md).

## Clean up

**Nothing is torn down.** The plugin, the namespace and the three pods stay for [lab 11](11-two-nodes-two-pod-cidrs-no-route.md) and [lab 12](12-a-malformed-result-at-the-cri-seam.md). **The topology stays.**

Write the undo down now, while it is obvious. [Lab 31](31-kube-proxy-replaced-by-map-lookups.md) needs it:

```sh
# not run now — the undo, written down while it is obvious
# ssh zain@10.10.10.131 'sudo rm /etc/cni/net.d/05-academy.conflist; sudo rm -rf /var/lib/cni/academy'
```

??? info "Resource notes"
    Three `agnhost` pods, about 45 MiB, on the worker. The plugin binary is a few MiB on disk. The phase is still at 6.5GB.
