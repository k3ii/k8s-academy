<a id="a-ca-and-a-serving-cert-by-hand"></a>
# A CA, a serving cert with the right SANs, and a `caBundle`

!!! abstract "At a glance"
    **You will build:** on [`forge`](../../strands/lab-topologies.md#build-guest), a CA key and certificate, a serving certificate signed by it whose SANs cover every name the apiserver might use to reach `forge`, and the base64 value that goes in a webhook's `caBundle`. Every webhook in this phase is served with these.

    **Before you start:** `forge` only. No topology yet: [lab 18](18-the-webhook-the-apiserver-dials.md) brings up the phase's first cluster. You need [lab 4](04-mis-sign-a-client-cert.md), which showed that *wrong issuer* and *wrong identity* fail differently.

    **Keep it running:** `~/webhook-pki/` is used by labs 18, 19, 21 and 22.

## Why this matters

This is lab 4's PKI from the server side. [The strand's rule is `openssl` first](../../strands/build-mechanics.md#webhook-tls), with automation second, because every certificate mistake later in the phase only makes sense once you've signed a certificate yourself. [Lab 19](19-change-one-san.md) breaks one SAN on purpose, and [lab 22](22-the-mutating-webhook-cert-manager-signs.md) hands the job to `cert-manager`.

## Setup

### 1. Stop the hand-started control plane

Modules 3.1 and 3.2 are finished with it. An apiserver left on `:6443` on `forge` will confuse you later.

```sh
pkill -f 'kube-apiserver --etcd-servers'
pkill -f '^etcd --data-dir .*/apiserver/etcd-data'
rm -rf ~/apiserver/etcd-data /tmp/audit.log
kubectl config delete-context admin; kubectl config delete-context nobody
kubectl config delete-context kubeletA; kubectl config delete-cluster forge
ss -ltnp | grep -E '6443|2379'
```

:white_check_mark: **Expect:** the last command prints nothing. Both processes are gone.

You can keep `~/apiserver/`. Nothing later needs it. The webhook PKI goes in its own directory, `~/webhook-pki/`.

## Steps

### 1. Create a CA

Make it valid for the length of the phase, not a decade:

```sh
mkdir -p ~/webhook-pki && cd ~/webhook-pki
openssl genrsa -out ca.key 2048
openssl req -x509 -new -nodes -key ca.key -sha256 -days 90 \
  -subj "/CN=academy-webhook-ca" -out ca.crt
```

:white_check_mark: **Expect:** `ca.key` and `ca.crt` exist.

### 2. Create a serving key and certificate

Put **the SANs in a config file used at signing time**, not on the CSR. A SAN added to the CSR with `-addext` isn't copied into the certificate unless you tell the signer to copy it.

```sh
openssl genrsa -out tls.key 2048
cat > san.cnf <<'CNF'
[req]
distinguished_name = dn
[dn]
[v3]
subjectAltName = @alt
basicConstraints = CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
[alt]
DNS.1 = forge.lab
DNS.2 = forge
IP.1  = 10.10.10.125
CNF
openssl req -new -key tls.key -subj "/CN=forge.lab" -out tls.csr
openssl x509 -req -in tls.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -days 90 -sha256 -extfile san.cnf -extensions v3 -out tls.crt
```

:white_check_mark: **Expect:** `Certificate request self-signature ok` and a `subject=CN=forge.lab` line. `tls.crt` exists.

### 3. Produce the `caBundle` value

It's the **CA** certificate, as base64 of the PEM file, on one line. Not the serving cert, and not a fingerprint.

```sh
base64 -w0 ca.crt > ca.b64
wc -c ca.b64
```

:white_check_mark: **Expect:** a single byte count followed by `ca.b64`. Write it down.

### 4. Check what you made

```sh
openssl x509 -in tls.crt -noout -text | grep -A2 'Subject Alternative Name'
openssl x509 -in tls.crt -noout -issuer -subject -dates
openssl verify -CAfile ca.crt tls.crt
openssl s_client -connect forge.lab:8443 -CAfile ca.crt </dev/null 2>&1 | head -5   # nothing is listening yet
```

:white_check_mark: **Expect:**

- The SAN block lists `DNS:forge.lab, DNS:forge, IP Address:10.10.10.125`.
- The issuer is `CN=academy-webhook-ca`, and the dates span 90 days.
- `tls.crt: OK`.
- `s_client` fails to connect, because nothing is listening yet.

:warning: **`openssl verify` checks the chain, not the name.** A certificate with **no** SAN extension at all still gets `OK`. Nothing in this lab catches a missing SAN. [Lab 19](19-change-one-san.md) does, and by then a cluster depends on it.

**Why `CN=forge.lab` does nothing useful:** Go's TLS stack stopped using the Common Name for hostname checks in Go 1.15. A certificate with the right CN and no SAN fails against every Go client, the apiserver included, with `x509: certificate relies on legacy Common Name field, use SANs instead`.

## Takeaway

> The name the client dials must be in the SANs. The `caBundle` is the CA that signed the certificate, not the certificate itself.

## Write down

- [ ] The three SANs, and why each one is there.
- [ ] The sentence about the CN being decorative.
- [ ] The byte length of `ca.b64`. It's a cheap tripwire: when [lab 26 corrupts a `caBundle`](26-3c1-corrupt-a-cabundle.md), an unchanged length tells you the damage was a flipped byte, not a truncation.

## Clean up

The hand-started apiserver and its etcd were removed in Setup. **Keep `~/webhook-pki/`.** Labs 18, 19, 21 and 22 use it. No topology is up yet.

??? info "Resource notes"
    This lab adds nothing. `forge` stays at 2560MB from [lab 5](05-hand-start-an-apiserver.md). Lab 18 brings up [`pair`](../../strands/lab-topologies.md#pair) beside it, for 7.5GB in total against [the 9.5GB ceiling](../../strands/lab-topologies.md#ceiling).
