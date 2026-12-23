<a id="provision-and-kubeadm-init"></a>
# A two-node cluster, stood up by hand

!!! abstract "At a glance"
    **You will build:** a [`pair`](../../strands/lab-topologies.md#pair) cluster, made by hand with `kubeadm init`, `kubeadm join` and one CNI manifest. Both nodes reach `Ready`.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) from Phase 0 is already gone. [Lab 22 of Phase 0](../00/22-find-your-container-in-config-json.md) destroyed it. This is the first lab in Phase 1, and the first one that costs RAM.

    **Keep it running:** labs 2 to 23 all run on this cluster. Keep the full terminal transcript of steps 1 to 6, because [lab 2](02-what-kubeadm-generated.md) needs it.

## Why this matters

Every later lab in this phase runs on this cluster, so you should know every piece of it. You install the runtime and `kubeadm` yourself, and you watch the node go from `NotReady` to `Ready`. That `NotReady` state is the most common "broken cluster" people meet, and it isn't broken. You also see why the join line carries a CA hash: the cluster refuses a node that can't prove which cluster it is talking to.

## Setup

### 1. Provision `pair`

Follow [the five provision steps](../../strands/lab-topologies.md#provision) with `topology=pair`. This page doesn't repeat them. Two of them catch people on the first run:

- `ssh hopper` is mandatory.
- `just gate <node>` is not optional.

:white_check_mark: **Expect:** two configured Debian guests, `.130` (control plane) and `.131` (worker).

### 2. Put Kubernetes on both nodes yourself

[When the five steps finish, Kubernetes is not on the node](../../strands/lab-topologies.md#node-baseline). There's no container runtime and no `kubeadm`. Installing them is your job, not `factory`'s. This holds for every lab in this phase.

Run [the procedure in the strand](../../strands/lab-topologies.md#node-baseline-steps) on `.130` and on `.131`, before anything below.

:white_check_mark: **Expect:** on both nodes, `kubeadm version` prints a version and `sudo systemctl is-active containerd` prints `active`.

Three parts of that procedure are worth reading, not just pasting. Note which of the three you would have caught:

- **The containerd tarball fails loudly, and first.** If you use `apt-get install -y containerd` instead, step 2 below prints a `RuntimeConfig` warning. One minor version later, step 2 refuses to run at all. Debian's containerd is a dead end. [The strand has the whole story](../../strands/lab-topologies.md#node-baseline-steps).
- **`SystemdCgroup = true` fails loudly, but late.** Get it wrong and the kubelet reports the node as `NotReady`, naming the cgroup driver.
- **The CNI plugin directory used to fail silently. It no longer does.** The old baseline pointed containerd at `/usr/lib/cni`, while the plugins sat in `/opt/cni/bin`. The node reached `Ready` before any pod could start. Upstream containerd and `kubernetes-cni` now agree on the directory, so you inherit the fix. Keep the lesson: a node's own success signal can fire before the thing that matters works.

## Steps

### 1. Initialise the control plane on `.130`

Pull the images first, in their own command. Then run `init`:

```sh
sudo kubeadm config images pull

sudo kubeadm init \
  --pod-network-cidr=10.244.0.0/16 \
  --apiserver-advertise-address=10.10.10.130 \
  | tee ~/kubeadm-init.log
```

:white_check_mark: **Expect:** `init` completes and ends with instructions and a `kubeadm join` line.

**Why pull first:** during the pull, `init` prints nothing between `This might take a minute or two` and the `[certs]` phase. Through a `tee`, that looks exactly like a hang, and you'll want to press `Ctrl-C` while it's working fine. `kubeadm` names the pull command itself, just before the silence starts.

**Why `--pod-network-cidr` matters:** Flannel reads the `podCIDR` field of the Node object. The controller-manager fills that field only because you passed this flag. With a wrong value, every pod stays in `ContainerCreating` forever, and the error names neither flag.

### 2. Read the end of the output before you act on it

Read the last twenty lines. `kubeadm` prints three things:

- the `mkdir -p $HOME/.kube` commands that give you a kubeconfig;
- a reminder to install a CNI;
- a `kubeadm join` line with a token and a CA cert hash.

Run the kubeconfig commands it prints:

```sh
mkdir -p $HOME/.kube
sudo cp -i /etc/kubernetes/admin.conf $HOME/.kube/config
sudo chown $(id -u):$(id -g) $HOME/.kube/config
```

Copy the join line somewhere safe.

:white_check_mark: **Expect:** `kubectl` now talks to the cluster.

:warning: **If you lose the join line, or it's older than 24 hours**, the token has expired. Run `kubeadm token create --print-join-command` for a new one.

### 3. Look at the node before any CNI

```sh
kubectl get nodes
kubectl describe node
```

:white_check_mark: **Expect:** the node is `NotReady`. One condition in `describe node` says why. Write that message down word for word.

**Why:** the cluster isn't broken. It's waiting for a network plugin.

### 4. Install Flannel

Flannel is one manifest:

```sh
kubectl apply -f https://github.com/flannel-io/flannel/releases/latest/download/kube-flannel.yml
kubectl get nodes -w
```

:white_check_mark: **Expect:** the node flips to `Ready`.

### 5. Join the worker

On `.131`, run the join line from step 2 under `sudo`. Then go back to `.130` and watch:

```sh
kubectl get nodes -w
```

:white_check_mark: **Expect:** the second node registers and reaches `Ready`.

### 6. Check what you built

```sh
kubectl get nodes -o wide
kubectl get pods -A
WORKER=$(kubectl get nodes -l '!node-role.kubernetes.io/control-plane' -o name)
kubectl get $WORKER -o jsonpath='{.spec.podCIDR}{"\n"}'
```

On `.131`, look at the manifests directory:

```sh
sudo ls /etc/kubernetes/manifests/
```

:white_check_mark: **Expect:**

- Five namespaces exist: the four every cluster starts with (`default`, `kube-node-lease`, `kube-public`, `kube-system`) and `kube-flannel`.
- The control-plane pods, CoreDNS and `kube-proxy` sit in `kube-system`. The Flannel pods, one per node, sit in `kube-flannel`, because its manifest brought its own namespace.
- The two nodes have `podCIDR` allocations that don't overlap.
- The worker has no `/etc/kubernetes/manifests` content of its own.

### 7. Break a join on purpose

On `.131`, run the join line again, unchanged.

:white_check_mark: **Expect:** the join fails at *preflight*, before it contacts the cluster. The errors name `/etc/kubernetes/kubelet.conf` and `/etc/kubernetes/pki/ca.crt` (they already exist) and port `10250` (the kubelet already holds it).

**Why:** `kubeadm` won't join a node that is already joined. To reach discovery, you have to tell it to skip these checks.

Now change one hex character of the `--discovery-token-ca-cert-hash` value, and add `--ignore-preflight-errors=all` to the line.

:warning: **Change the hash first.** With the checks ignored, a correct hash goes on to rewrite the kubelet's config on a working node.

:white_check_mark: **Expect:** the join now fails at *discovery*, before any TLS bootstrap. The message says the cluster CA in the `cluster-info` ConfigMap is invalid: `none of the public keys "sha256:…" are pinned`.

**Why:** that refusal is the reason the hash is in the line. The cluster refused a node that couldn't prove which cluster it was talking to. Nothing was written to the worker, so it stays `Ready`.

## Takeaway

> A `NotReady` node before the CNI is installed is not a broken cluster. It is a cluster waiting for its network.

## Write down

- [ ] The `NotReady` condition message from step 3, word for word.
- [ ] One sentence on why the CNI satisfies that condition, and not the kubelet.
- [ ] Which of the three install pitfalls in Setup you would have caught.

## Clean up

Nothing to delete: this lab only created the cluster. **Keep the topology up.** Labs 2 to 23 all run on it, and [each provision costs minutes](../../strands/lab-topologies.md#teardown).

??? info "Resource notes: why Flannel, not Cilium"
    [Module 1.1](../../phases/01-operate-shallow.md#m1-1) offers either and calls the choice thin. On `pair` it isn't, for two reasons:

    - One Cilium agent per node costs more RAM than MetalLB and ingress-nginx together, and both of those arrive in [lab 14](14-four-ways-to-expose.md).
    - Cilium's main gain is the eBPF datapath. That's a [Phase 7](../../phases/07-networking.md) subject, and Phase 1 shouldn't go there.

    Flannel is the smallest thing that meets the CNI dependency. Nothing in Phase 1 reads the CNI, so this doesn't weaken the plan.
