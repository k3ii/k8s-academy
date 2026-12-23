<a id="change-one-san"></a>
# One SAN wrong, recognised from the apiserver's log in two minutes

!!! abstract "At a glance"
    **You will learn:** change one Subject Alternative Name on the webhook's serving certificate, and leave the CA, the `caBundle`, the network path and the process alone. You get `x509: certificate is valid for ⟨…⟩, not forge.lab`. A wrong CA gives a *different* string, and you can tell the two apart from the log alone.

    **Before you start:** [the working webhook](18-the-webhook-the-apiserver-dials.md) and [the SAN block](17-a-ca-and-a-serving-cert-by-hand.md). You need [`pair`](../../strands/lab-topologies.md#pair), continued from [stage 1](18-the-webhook-the-apiserver-dials.md), with the `go run` webhook still up on `forge`.

## Why this matters

This is [the checklist's two-minute item](../../phases/03-api-machinery.md#checklist). It only means something as a *timed* exercise, so start a clock. With `failurePolicy: Fail` the cluster refuses writes while you diagnose, so the pressure to guess is real. That's the honest version of this failure, and the reason [the chaos drill](26-3c1-corrupt-a-cabundle.md) exists.

## Setup

### 1. Make two broken certificates

Let a script do the breaking, so the failure you diagnose isn't one you picked. Write both broken certificates now and give them opaque names:

```sh
cd ~/webhook-pki
sed 's/forge\.lab/forge.wrong/' san.cnf > san-badname.cnf
openssl x509 -req -in tls.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -days 90 -sha256 -extfile san-badname.cnf -extensions v3 -out tls-A.crt

openssl genrsa -out other-ca.key 2048
openssl req -x509 -new -nodes -key other-ca.key -sha256 -days 90 \
  -subj "/CN=not-the-academy-ca" -out other-ca.crt
openssl x509 -req -in tls.csr -CA other-ca.crt -CAkey other-ca.key -CAcreateserial \
  -days 90 -sha256 -extfile san.cnf -extensions v3 -out tls-B.crt
```

:white_check_mark: **Expect:** `tls-A.crt` and `tls-B.crt` exist.

`tls-A.crt` keeps the right issuer and loses the right name. `tls-B.crt` keeps the right name and loses the right issuer. Both use the same private key, so nothing else changes.

## Steps

### 1. Load one at random

Pick one without looking, restart the webhook with it, and start the clock:

```sh
C=$(ls tls-[AB].crt | shuf -n1)     # do not echo $C
pkill -f 'addr :8443' ; cd ~/k8s-academy/build/03-validating-webhook
go run . --tls-cert ~/webhook-pki/$C --tls-key ~/webhook-pki/tls.key --addr :8443 &
```

:white_check_mark: **Expect:** the webhook starts again on `:8443`.

**Why `'addr :8443'` and not `'go run .'`:** `go run` builds a binary and starts it as a child process. Killing the `go` command doesn't stop the child, which keeps holding the port. The pattern `addr :8443` matches both.

### 2. Try an admitted write

```sh
kubectl -n tenant run probe --image=busybox --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"probe","image":"busybox","resources":{"limits":{"memory":"32Mi"}}}]}}'
```

:white_check_mark: **Expect:** refused with `failed calling webhook "memlimit.academy.local"`, even though the Pod has a limit.

### 3. Diagnose from the apiserver's log only

Name which certificate is loaded *before* you look at it. Then stop the clock.

```sh
ssh zain@10.10.10.130 'sudo crictl logs $(sudo crictl ps -q --name kube-apiserver) 2>&1 | tail -30'
kubectl -n tenant run probe2 --image=busybox --restart=Never 2>&1 | tail -3
```

:white_check_mark: **Expect:** both failures reach the client as `failed calling webhook "memlimit.academy.local"`, then `tls: failed to verify certificate:` and an `x509` string. Everything up to the `x509` part is identical. The `x509` part isn't:

- **Wrong SAN:** `x509: certificate is valid for forge.wrong, forge, not forge.lab`. The chain verified. The *name* didn't match. The fix is a new certificate.
- **Wrong CA:** `x509: certificate signed by unknown authority`. The chain didn't verify, and the name was never checked. The fix is a new `caBundle`, or a certificate from the CA the bundle names.

The apiserver log has the same text in a `Failed calling webhook, failing closed` line.

**Why the IP isn't in the list:** the apiserver dialled a hostname, so Go lists only the DNS names in the certificate. It would list the IP addresses if you had dialled an IP.

**Why two minutes is generous:** once you fix the discriminator in mind, it's `valid for` against `unknown authority`. That's exactly what the drill trains.

### 4. Reveal

```sh
openssl x509 -in ~/webhook-pki/$C -noout -issuer -ext subjectAltName
```

:white_check_mark: **Expect:** the issuer and SANs match your diagnosis.

## Takeaway

> `valid for … not …` means the name is wrong. `unknown authority` means the CA is wrong. The wrapper around them is the same.

## Write down

- [ ] The two `x509` strings, verbatim.
- [ ] The words that tell them apart.
- [ ] Your time, and which certificate you guessed.
- [ ] Both rows, added to [the running list of failures that look identical from the client](04-mis-sign-a-client-cert.md). It now has four entries, at three different layers.

## Clean up

Restore the good certificate and confirm admission works again:

```sh
pkill -f 'addr :8443' ; rm -f ~/webhook-pki/tls-A.crt ~/webhook-pki/tls-B.crt ~/webhook-pki/other-ca.* ~/webhook-pki/san-badname.cnf
cd ~/k8s-academy/build/03-validating-webhook
go run . --tls-cert ~/webhook-pki/tls.crt --tls-key ~/webhook-pki/tls.key --addr :8443 &
kubectl -n tenant delete pod --all
```

**The topology stays.**
