<a id="what-kubeadm-generated"></a>
# The map of what kubeadm left on disk

!!! abstract "At a glance"
    **You will build:** a one-page map of every file `kubeadm init` generated, grouped by what each file is for. The map is [a gate condition](../../phases/01-operate-shallow.md#gate), and [Phase 3](../../phases/03-api-machinery.md) greps these exact files.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) from [lab 1](01-provision-and-kubeadm-init.md) is still up. Answer [module 1.1's `staging.md` question](../../phases/01-operate-shallow.md#m1-1) first, not after.

## Why this matters

You're about to look at a directory full of certificates and kubeconfigs. The `staging.md` answer explains why `k8s.io/client-go` is a published repo of its own. With that answer in mind, the files in `/etc/kubernetes/*.conf` read as *client configuration for different clients*. Without it, they look like five similar files. This cluster won't outlive the phase, but the map will.

## Steps

### 1. Inventory the control-plane node

On `.130`, list the three `/etc/kubernetes` directories, plus `/var/lib/kubelet`:

```sh
sudo ls -la /etc/kubernetes/manifests/   # static pods
sudo ls -la /etc/kubernetes/pki/         # the CA and every cert it signed
sudo ls -la /etc/kubernetes/*.conf       # kubeconfigs
sudo ls -la /var/lib/kubelet/            # config.yaml, pki/, and the kubelet's own kubeconfig
```

:white_check_mark: **Expect:** static pod manifests, a PKI tree, the kubeconfigs, and the kubelet's own directory.

### 2. Read every certificate

For each certificate, print who signed it, who it identifies, and what it may be used for:

```sh
for c in /etc/kubernetes/pki/*.crt /etc/kubernetes/pki/etcd/*.crt; do
  echo "== $c"
  sudo openssl x509 -in "$c" -noout -subject -issuer -ext subjectAltName,extendedKeyUsage
done
```

Three of these certificates are CAs, not leaves: their subject and issuer are the same. Find them. Then find the leaf that is signed by neither `ca` nor `etcd/ca`, and say why each is the way it is.

:white_check_mark: **Expect:** three CAs, not one: `ca`, `etcd/ca` and `front-proxy-ca`.

**Why:** the third CA signs one leaf, `front-proxy-client`, and serves the aggregation layer. Once you've seen it, the `--requestheader-*` flags in [lab 3](03-static-pod-flags-vs-local-up.md) stop being mysterious.

### 3. Name the client behind each kubeconfig

There are five: `admin.conf`, `super-admin.conf`, `controller-manager.conf`, `scheduler.conf` and `kubelet.conf`. For each one, name the client it's for. Then extract the identity it presents. For the scheduler:

```sh
sudo grep -o 'client-certificate-data: .*' /etc/kubernetes/scheduler.conf \
  | cut -d' ' -f2 | base64 -d | openssl x509 -noout -subject
```

:white_check_mark: **Expect:** one `subject=` line per kubeconfig, naming the identity that client presents.

`kubelet.conf` has no `client-certificate-data`. It points at a file instead, which is step 4.

**Why:** the `O=` field is the group that RBAC binds against. Compare `admin.conf` with `super-admin.conf`. `admin.conf` is in `kubeadm:cluster-admins`, a group that a ClusterRoleBinding makes cluster-admin, so you can revoke it. `super-admin.conf` is in `system:masters`, which skips RBAC entirely and can't be revoked. That's why `kubeadm` writes it on this node only, and why you don't use it day to day.

### 4. Find the kubelet's client certificate

Look in `/var/lib/kubelet/pki`, which the fourth command in step 1 led you to. `grep client- /etc/kubernetes/kubelet.conf` shows the path.

:white_check_mark: **Expect:** the kubelet's client certificate is *not* in `/etc/kubernetes/pki`. It lives under `/var/lib/kubelet/pki`, and a different mechanism rotates it.

### 5. Run the same inventory on the worker

Repeat step 1 on `.131`.

:white_check_mark: **Expect:** the worker has `/var/lib/kubelet`, one kubeconfig (`kubelet.conf`), `pki/ca.crt` with no `ca.key`, and an empty `manifests/`. Nothing else. Say what that asymmetry means about where cluster state lives.

**Why:** the worker holds only the CA's public half, so it can check the apiserver. It can't sign anything.

### 6. Check your work against the answer key

```sh
sudo kubeadm certs check-expiration
```

Run it on `.130` only *after* step 2, because it's the answer key. It prints the whole PKI as a table.

:white_check_mark: **Expect:** each certificate's expiry and the CA it descends from. Every leaf expires in one year. The CAs expire in ten.

## Takeaway

> Every file `kubeadm` wrote has a writer, a reader, and something that breaks without it.

## Write down

- [ ] The one-page map. One line per file, saying **what writes it, what reads it, and what breaks if you delete it**.
- [ ] Write it now, while the cluster is up. [This cluster doesn't outlive the phase](24-the-incident-note.md), and Phase 3 reads the map, not the guest.

## Clean up

Nothing was created. **Keep the topology up.**
