<a id="the-webhook-behind-a-service"></a>
# Stage 2: what `clientConfig.service` actually costs

!!! abstract "At a glance"
    **You will build:** the same webhook, with its logic unchanged, now running as a Deployment in `academy-build` behind a Service. Its certificate has Kubernetes DNS names as SANs, and it's registered with `clientConfig.service` instead of `clientConfig.url`. Everything you add here is the cost of the swap. The point is to have paid it on purpose once.

    **Before you start:** [stage 1](18-the-webhook-the-apiserver-dials.md), and the edit-run cycle time you recorded there. You're about to destroy that number. You need [`pair`](../../strands/lab-topologies.md#pair), continued from [the comparison](20-the-same-rejection-twice.md).

    **Keep it running:** the Deployment, Service, Secret, image and webhook configuration are the platform for labs [22](22-the-mutating-webhook-cert-manager-signs.md), [23](23-reinvocation-observed.md), [24](24-matchconditions-stop-the-call.md) and [26](26-3c1-corrupt-a-cabundle.md).

## Why this matters

[The strand's two-stage argument](../../strands/build-mechanics.md#two-stages) says you should be able to list what `clientConfig.service` requires from having done it, not from reading about it. Every object you create below goes on that list.

## Steps

Nothing in `admit.go` changes.

### 1. Make a second certificate

The name changed. The apiserver will dial `academy-webhook.academy-build.svc`, so that's what the SAN must say. Add the longer and shorter forms too, in case anything else ever dials it:

```sh
cd ~/webhook-pki
cat > svc-san.cnf <<'CNF'
[req]
distinguished_name = dn
[dn]
[v3]
subjectAltName = @alt
basicConstraints = CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
[alt]
DNS.1 = academy-webhook.academy-build.svc
DNS.2 = academy-webhook.academy-build.svc.cluster.local
DNS.3 = academy-webhook.academy-build
CNF
openssl genrsa -out svc-tls.key 2048
openssl req -new -key svc-tls.key -subj "/CN=academy-webhook.academy-build.svc" -out svc-tls.csr
openssl x509 -req -in svc-tls.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -days 90 -sha256 -extfile svc-san.cnf -extensions v3 -out svc-tls.crt
```

:white_check_mark: **Expect:** `svc-tls.crt` exists, signed by the same CA.

**Why this matters:** the CA is the same, so **`caBundle` doesn't change.** The part that felt hard in stage 1 survives the swap untouched.

### 2. Build a container image

Use [`scratch`, as the strand says](../../strands/build-mechanics.md#base-image):

```dockerfile
FROM scratch
COPY validating-webhook /validating-webhook
ENTRYPOINT ["/validating-webhook"]
```

```sh
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o validating-webhook .
docker buildx build --platform linux/amd64 -t forge.lab:5000/validating-webhook:v1 --push .
```

:white_check_mark: **Expect:** the push succeeds to `forge.lab:5000`.

### 3. Give it an identity

Create [namespace `academy-build`, one ServiceAccount and one hand-written ClusterRole](../../strands/build-mechanics.md#identity). Write the ClusterRole before the Deployment, from first principles: list every API call the binary makes. Read `admit.go` again if you need to. The answer is more interesting than it looks.

:white_check_mark: **Expect:** the namespace, ServiceAccount and ClusterRole (with its binding) exist.

### 4. Decide the memory request and limit

Base [the request and limit decision](../../strands/build-mechanics.md#sizing) on a measurement, not a guess. Stage 1 ran as a process on `forge`, not a Pod, so measure it there while it's still running:

```sh
ps -eo rss,args | grep '[a]ddr :8443'
```

:white_check_mark: **Expect:** two lines. One is the `go` command, and the other is the webhook binary that `go run` built. The binary's RSS (in KiB) is the number to size from.

### 5. Write the Deployment and the Service

A Deployment with one replica, mounting the certificate and key from a Secret, with the request and limit from step 4. A Service on port 443, targeting 8443.

:white_check_mark: **Expect:** `kubectl -n academy-build get pods,svc,endpointslices` shows one `Running` pod, the Service, and an endpoint on 8443.

### 6. Change the registration, and only this

```yaml
clientConfig:
  service:
    name: academy-webhook
    namespace: academy-build
    path: /validate-pods
    port: 443
  caBundle: <unchanged>
```

:white_check_mark: **Expect:** the configuration is accepted.

### 7. Time the new edit-run cycle

Change the deny message again. This time the cycle is build, push, roll out, wait.

:white_check_mark: **Expect:** minutes, not seconds. Put it next to stage 1's number.

## Verify from outside

The webhook must reject and admit exactly as it did in stage 1, with the `go run` process on `forge` **stopped**, so the old path can't still be serving:

```sh
pkill -f 'addr :8443'
kubectl -n tenant run nolimit --image=busybox --restart=Never
kubectl -n tenant run withlimit --image=busybox --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"withlimit","image":"busybox","resources":{"limits":{"memory":"32Mi"}}}]}}'
kubectl -n academy-build logs deploy/academy-webhook | tail
kubectl auth can-i --list --as=system:serviceaccount:academy-build:academy-webhook
```

:white_check_mark: **Expect:** the same admission behaviour, with a completely different operational shape:

- **The ClusterRole is empty, and that's the right answer.** The webhook makes no API calls. The apiserver calls *it*, with the object in the request body. `auth can-i --list` shows only the discovery and self-review rules every authenticated identity has. A webhook that needs a ClusterRole has decided to look something up. That's a design choice with an availability cost, not a default.
- **`kubectl exec` into the pod fails** with `executable file not found in $PATH`, because the image is `scratch` and has no `sh`. The way in is `kubectl debug -it <pod> --image=busybox --target=academy-webhook`. Doing it once here is worth more than reading about ephemeral containers later.

:warning: **If you scale the Deployment to zero, or the pod isn't ready**, admission fails with `dial tcp <cluster IP>:443: connect: connection refused`. The apiserver dials the Service's cluster IP, and kube-proxy rejects the connection because there's no ready endpoint. That's a *fifth* failure string for [the running list](04-mis-sign-a-client-cert.md), and one a `url`-mode webhook never produces. (If the apiserver ran with `--enable-aggregator-routing`, it would pick an endpoint itself and say `no endpoints available for service "academy-webhook"` instead. kubeadm doesn't turn that on.)

:warning: **If you mix up the ports:** `service.port` is the Service's port, not the container's. A `service.port` that the Service doesn't have fails with `no service port 8443 found for service "academy-webhook"`. A wrong `targetPort` on the Service gives `connection refused`, which looks like the pod is broken when it's fine.

## Takeaway

> Swapping `url` for `service` doesn't change the webhook. It adds an image, an identity, a Secret, a Deployment and a Service, and it turns a cycle of seconds into one of minutes.

## Write down

- [ ] The two cycle times.
- [ ] The empty-ClusterRole finding, with the sentence that explains it.
- [ ] The memory limit decision and the reason for it.
- [ ] **The list of objects that had to exist for `clientConfig.service` to work.** That list is the answer to *what the swap costs*.

??? note "Scope"
    No leader election, no HA, no PodDisruptionBudget. One replica is correct here. Its consequences are [the chaos drill's](26-3c1-corrupt-a-cabundle.md) subject.

## Clean up

Delete the pods:

```sh
kubectl -n tenant delete pod --all
```

**Keep everything else.** The Deployment, Service, Secret, image and webhook configuration are the platform that [the mutating webhook](22-the-mutating-webhook-cert-manager-signs.md), [the reinvocation demonstration](23-reinvocation-observed.md), [the match conditions](24-matchconditions-stop-the-call.md) and [the chaos drill](26-3c1-corrupt-a-cabundle.md) all build on. **The topology stays.**

??? info "Resource notes"
    The Deployment is one small Go process. The image is about 12MB, and the pod's working set is [the 564 MiB shape's](../../strands/build-mechanics.md#measurements) runtime, not its build peak. It doesn't change the arithmetic: `pair` 5.0GB + `forge` 2560MB = 7.5GB, unchanged. The registry container on `forge` is already counted in `forge`'s allocation.
