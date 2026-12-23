<a id="3c5-an-expired-component-certificate"></a>
# 3.C5 — x509 from the inside, and the order recovery has to happen in

!!! abstract "At a glance"
    **You will learn:** an expired client certificate on a control-plane component is rejected by the apiserver's authentication, with a `401`, just like the wrong-CA cert in [lab 4](04-mis-sign-a-client-cert.md). It is a different failure from the serving-cert errors you met in labs 19 and 26. Recovery has a **required order**: the certificate, then the kubeconfig that embeds it, then the process. `kubeadm certs renew` does the first two and not the last.

    **Before you start:** [the mis-signed client cert](04-mis-sign-a-client-cert.md), [the changed SAN](19-change-one-san.md) and [the corrupted caBundle](26-3c1-corrupt-a-cabundle.md) produced the other members of the `x509` family. This lab closes [the running list](04-mis-sign-a-client-cert.md). It's the last lab on [`pair`](../../strands/lab-topologies.md#pair).

## Why this matters

kubeadm certificates last a year. A cluster that nobody upgraded for a year breaks in a very specific way: the apiserver looks healthy, `kubectl` works, and nothing happens. Knowing that symptom, the exact log line, and the order of the fix turns a confusing outage into a five-minute repair. It's also a common CKA task.

## Setup

### 1. Don't move the clock

[The chaos strand](../../strands/chaos.md#manual-drills) rules that out. On this topology etcd shares the node, and skewing its clock breaks more than it teaches. Instead, you'll issue a replacement certificate that is **already expired**, signed by the real CA, and install it in place of a live one.

:white_check_mark: **Expect:** nothing to run. Just don't touch `timedatectl`.

### 2. Back up the PKI

You're about to overwrite a working credential:

```sh
ssh zain@10.10.10.130 'sudo tar czf /root/pki-backup.tgz /etc/kubernetes/pki /etc/kubernetes/*.conf && ls -l /root/pki-backup.tgz'
```

:white_check_mark: **Expect:** a file of a few tens of kilobytes.

### 3. Read the current expiry dates

You should be able to type this from memory by the end of the drill:

```sh
ssh zain@10.10.10.130 'sudo kubeadm certs check-expiration'
```

:white_check_mark: **Expect:** a table of certificates and kubeconfigs, all with about a year left, and the two CAs with about ten years.

## Steps

### 1. Pick the target

Use the client certificate embedded in `controller-manager.conf`. It belongs to a component, not to your admin access. Its failure is loud but not fatal to the cluster.

:white_check_mark: **Expect:** you can say why you did **not** pick `apiserver.crt`.

**Why:** `apiserver.crt` is the serving certificate. If it expired, every client's TLS handshake would fail, including yours, the kubelets' and every controller's. You would lose the API, not just one component.

### 2. Mint an already-expired certificate from the real CA

On `.130`:

```sh
sudo openssl req -new -newkey rsa:2048 -nodes -keyout /tmp/cm.key \
  -subj "/CN=system:kube-controller-manager" -out /tmp/cm.csr
sudo openssl x509 -req -in /tmp/cm.csr \
  -CA /etc/kubernetes/pki/ca.crt -CAkey /etc/kubernetes/pki/ca.key -CAcreateserial \
  -not_before 20240101000000Z -not_after 20240102000000Z -out /tmp/cm.crt
sudo openssl x509 -in /tmp/cm.crt -noout -dates -subject -issuer
```

:white_check_mark: **Expect:** `notAfter=Jan  2 00:00:00 2024 GMT`, subject `CN=system:kube-controller-manager`, issuer `CN=kubernetes`.

:warning: **If `openssl x509` rejects `-not_before`**, your OpenSSL is older than 3.4. Use `faketime '2024-01-01' openssl x509 -req ... -days 1` instead. Fake the time for the signing command only, never for the node. Either way the certificate must be **validly signed** and **expired**. Otherwise you have repeated [lab 4](04-mis-sign-a-client-cert.md).

### 3. Install it and restart the component

On `.130`, embed the new cert and key in the kubeconfig. Then restart the static pod by moving its manifest out and back:

```sh
sudo kubectl config set-credentials system:kube-controller-manager \
  --kubeconfig /etc/kubernetes/controller-manager.conf \
  --client-certificate=/tmp/cm.crt --client-key=/tmp/cm.key --embed-certs=true
sudo mv /etc/kubernetes/manifests/kube-controller-manager.yaml /root/
sleep 20
sudo mv /root/kube-controller-manager.yaml /etc/kubernetes/manifests/
sudo kubeadm certs check-expiration | grep controller-manager
```

:white_check_mark: **Expect:** `check-expiration` shows `controller-manager.conf` as `<invalid>`.

**Why:** touching a manifest doesn't restart a static pod. The kubelet only restarts it when the manifest goes away and comes back, or its content changes. The kubeadm docs give this move-and-wait method.

### 4. Diagnose it as if you had just walked in

The apiserver's side first, then the client's:

```sh
ssh zain@10.10.10.130 'sudo crictl ps -a --name kube-controller-manager'
ssh zain@10.10.10.130 'sudo crictl logs $(sudo crictl ps -a -l -q --name kube-controller-manager) 2>&1 | tail -30'
ssh zain@10.10.10.130 'sudo crictl logs $(sudo crictl ps -q --name kube-apiserver) 2>&1 | grep -i x509 | tail'
kubectl get leases -n kube-system kube-controller-manager -o yaml | grep -E 'holder|renew'
```

:white_check_mark: **Expect:**

- The apiserver logs `Unable to authenticate the request` with `x509: certificate has expired or is not yet valid: current time ... is after 2024-01-02T00:00:00Z`.
- The controller-manager logs `Unauthorized`, for example `unable to load configmap based request-header-client-ca-file: Unauthorized`, and exits. `crictl ps -a` shows it restarting with rising back-off.
- The lease's `renewTime` has stopped moving.

**Why:** the apiserver only *requests* a client cert during the TLS handshake. It checks the cert afterwards, in the x509 authenticator. So the handshake succeeds and the request fails authentication with `401`. The two log messages describe the same event from the two ends.

### 5. Look at the cluster symptom

```sh
kubectl create deploy probe --image=nginx
kubectl get deploy,rs,pods -l app=probe
kubectl create ns doomed && kubectl delete ns doomed --wait=false
kubectl get ns doomed
```

:white_check_mark: **Expect:**

- `kubectl` works perfectly. The Deployment object exists, but there is **no ReplicaSet** and no Pods.
- The namespace stays in `Terminating`.

**Why:** both of those are controller-manager jobs. **A dead controller-manager looks like a cluster that accepts your writes and ignores them.** That's much harder to spot than an outage.

### 6. Recover in the right order

On `.130`:

```sh
sudo kubeadm certs renew controller-manager.conf
sudo kubeadm certs check-expiration | grep controller-manager
```

:white_check_mark: **Expect:** `check-expiration` shows about a year left. But the controller-manager is still failing, and the ReplicaSet still doesn't exist.

**Why:** `kubeadm certs renew` rewrites the certificate inside the kubeconfig. It doesn't restart anything. A running or backing-off process keeps the credential it loaded at startup.

Now do the missing step, the restart, and check that it worked:

```sh
sudo mv /etc/kubernetes/manifests/kube-controller-manager.yaml /root/
sleep 20
sudo mv /root/kube-controller-manager.yaml /etc/kubernetes/manifests/
kubectl get leases -n kube-system kube-controller-manager -o yaml | grep -E 'holder|renew'
kubectl get deploy,rs,pods -l app=probe
kubectl get ns doomed
```

:white_check_mark: **Expect:** the lease renews again, the ReplicaSet and Pods appear, and `doomed` is gone.

## Takeaway

> "It says x509" isn't a diagnosis. Ask which side failed: the client's TLS handshake, or the apiserver's authentication.

| Fault | Message | Where it fails | What the caller sees |
|---|---|---|---|
| Client cert, wrong CA ([4](04-mis-sign-a-client-cert.md)) | `certificate signed by unknown authority` (apiserver log) | apiserver authentication | `401 Unauthorized` |
| Webhook caBundle, wrong CA ([26](26-3c1-corrupt-a-cabundle.md)) | `certificate signed by unknown authority` | TLS handshake, in the apiserver calling the webhook | admission error |
| Serving cert, wrong SAN ([19](19-change-one-san.md)) | `certificate is valid for X, not Y` | TLS handshake, in the client | connection error |
| Client cert, expired (here) | `certificate has expired or is not yet valid` (apiserver log) | apiserver authentication | `401 Unauthorized` |

None of them reaches authorization. That's why [lab 7](07-rejected-at-authorization-not-admission.md)'s `403` is a different kind of failure, even though it looks similar from a client.

## Write down

- [ ] The four-row table above.
- [ ] The step 5 symptom in one sentence.
- [ ] The recovery sequence as an ordered list you could follow under exam time pressure.

??? question "Check yourself"
    You run `kubeadm certs renew all` on a cluster whose certs expired. `check-expiration` is clean, but nothing works yet. What did you forget?

    ??? success "Answer"
        Restarting the control-plane static pods. Move each manifest out of `/etc/kubernetes/manifests`, wait about 20 seconds, and move it back. Also copy the renewed `admin.conf` to your own `~/.kube/config` if you use a copy.

## Clean up

Check that everything is healthy, then delete the test objects and the backup:

```sh
sudo kubeadm certs check-expiration
kubectl get leases -n kube-system kube-controller-manager -o yaml | grep renew
kubectl delete deploy probe
sudo rm -f /root/pki-backup.tgz /tmp/cm.key /tmp/cm.csr /tmp/cm.crt /etc/kubernetes/pki/ca.srl
```

**Destroy `pair`.** This is the end of module 3.5 and the last lab on it:

```sh
just tofu labs destroy
```

[Module 3.6](42-k0s-in-one-binary.md) provisions [`k0s-light`](../../strands/lab-topologies.md#k0s-light) fresh. The contrast it makes is weaker with a kubeadm cluster still running beside it.
