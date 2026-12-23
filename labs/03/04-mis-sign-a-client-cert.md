<a id="mis-sign-a-client-cert"></a>
# A wrong client cert fails at a nameable place

!!! abstract "At a glance"
    **You will learn:** a client cert signed by the wrong CA is rejected at *authentication*, with a `401`. A client cert signed by the right CA but carrying the wrong identity passes authentication and is rejected at *authorization*, with a `403`. The two look alike to the user, but they happen at two different stages.

    **Before you start:** no topology. You use the cluster you built in the browser playground in [lab 1](01-hand-wire-the-control-plane.md), and the CN/O column of its hop table. You also need the `--client-ca-file` flag you [found in source](02-every-flag-located-in-source.md).

## Why this matters

This is the only cluster in the phase where breaking a component credential costs nothing to repair. You have the CA, and the `openssl` commands are still in your scrollback. The difference between the two failures is [module 3.1](../../phases/03-api-machinery.md#m3-1)'s lesson about where a request is rejected. [Lab 7](07-rejected-at-authorization-not-admission.md) brings the same split back on your own apiserver, with a token instead of a cert.

## Steps

### 1. Make copy A: wrong CA

Take the controller-manager's kubeconfig as your template. Generate a fresh CA and sign a new client cert for `system:kube-controller-manager` with it. Same CN, same O, different issuer. Point a copy of the kubeconfig at it and save it as `/tmp/broken-a.conf`.

:white_check_mark: **Expect:** a kubeconfig whose cert chains to a CA the cluster has never seen.

### 2. Make copy B: wrong identity

Sign a client cert with the *cluster's real CA*, but give it `CN=nobody` and no `O`. Save the kubeconfig as `/tmp/broken-b.conf`.

:white_check_mark: **Expect:** a kubeconfig whose cert was issued by the cluster's own CA, with subject `CN=nobody`.

### 3. Use copy A

Watch the apiserver's log at `--v=4` or higher while you run:

```sh
kubectl --kubeconfig=/tmp/broken-a.conf get nodes
kubectl --kubeconfig=/tmp/broken-a.conf get nodes -v=8 2>&1 | tail -20
```

:white_check_mark: **Expect:**

- The client gets `401 Unauthorized`: `error: You must be logged in to the server (Unauthorized)`.
- The apiserver logs `Unable to authenticate the request`, with an error that ends `x509: certificate signed by unknown authority`.

**Why:** the TLS handshake succeeds. The apiserver only *requests* a client cert during the handshake, and checks it against `--client-ca-file` afterwards, in the x509 authenticator. A cert that fails that check is an authentication error. It isn't treated as anonymous, so it ends in `401`.

### 4. Use copy B

```sh
kubectl --kubeconfig=/tmp/broken-b.conf get nodes
kubectl --kubeconfig=/tmp/broken-b.conf get nodes -v=8 2>&1 | tail -20
```

:white_check_mark: **Expect:** a clean `403 Forbidden` naming `User "nobody"` and the resource it was refused: `nodes is forbidden: User "nobody" cannot list resource "nodes" ...`.

**Why:** the apiserver worked out *who you are* and is telling you that person may do nothing.

:warning: **If copy B gets `401`**, you broke the cert itself, not just the identity in it, and you have reproduced copy A by accident. Check the issuer before you conclude anything.

## Takeaway

> `401` means "I don't know who you are". `403` means "I know who you are, and you may not". They come from two different stages.

## Write down

- [ ] The two error strings, word for word, and the stage that produced each.
- [ ] The flag on the apiserver that decides stage one.

This starts the running list of *failures that look identical from the client and aren't*. [The SAN break](19-change-one-san.md) and [the expired credential](41-3c5-an-expired-component-certificate.md) both add to it.

## Clean up

Delete both broken kubeconfigs and their keys. Restore the controller-manager's real kubeconfig and confirm it reconciles again: `kubectl -n kube-system get events` should stop collecting failures. The playground goes when the session does. No topology is up in the homelab, and none has been in this module.
