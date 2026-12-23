<a id="the-mutating-webhook-cert-manager-signs"></a>
# The second webhook, with the certificate handled for you

!!! abstract "At a glance"
    **You will build:** the phase's second build artifact. It's a **mutating** admission webhook in `build/03-mutating-webhook/` that adds a default memory limit to any container without one, deployed in `academy-build`. `cert-manager` issues its serving certificate, and `cert-manager`'s CA injector (`cainjector`) writes its `caBundle` into the webhook configuration. You don't.

    **Before you start:** [the hand-certed webhook](21-the-webhook-behind-a-service.md). You need [`pair`](../../strands/lab-topologies.md#pair), continued from [stage 2](21-the-webhook-behind-a-service.md).

    **Keep it running:** the mutating webhook, `cert-manager` and both webhook configurations. [Lab 23](23-reinvocation-observed.md) needs both webhooks, and adds a third.

## Why this matters

The automation only teaches anything against the shape you already built by hand. [The strand puts `openssl` first for exactly this reason](../../strands/build-mechanics.md#webhook-tls), and the reason isn't repeated here.

## Setup

### 1. Install `cert-manager`

Read the resource notes at the end first.

```sh
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/latest/download/cert-manager.yaml
kubectl -n cert-manager rollout status deploy/cert-manager-webhook --timeout=5m
```

:white_check_mark: **Expect:** `deployment "cert-manager-webhook" successfully rolled out`.

Note this before you go further: **`cert-manager` ships its own admission webhook.** Installing a tool that helps you run webhooks meant running a webhook. If it's unhealthy, you can't create `Certificate` objects. Say that out loud once.

## Steps

### 1. Write the webhook

```
build/03-mutating-webhook/
  go.mod
  main.go          TLS server, one route: /mutate-pods
  mutate.go        the patch construction
  mutate_test.go   table test: input pod → expected JSON Patch
```

It must do four things:

1. **Return a JSON Patch, not a modified object.** The response carries `patchType: JSONPatch` and `patch`, the base64 of an RFC 6902 document. Build the patch from what you want to change, not by serialising the whole Pod. A webhook that returns a patch replacing `/spec` will fight every other webhook in the chain.
2. **Apply the rule:** for each container with no `resources.limits.memory`, add a `64Mi` limit. Leave containers that already have one alone. **When nothing needs changing, leave out both `patch` and `patchType`.** The apiserver rejects a response that has one without the other as an invalid response, so get this right.
3. **Be idempotent, on purpose.** Applying your own output to your own input must produce no patch. [The reinvocation reading](15-why-a-mutating-webhook-reruns.md) said this was a requirement, not good manners. This is where you enforce it: `mutate_test.go` needs a case that runs the handler twice.
4. **Log each call** like [the validating webhook](18-the-webhook-the-apiserver-dials.md): path, namespace, name, and whether a patch was produced. [Lab 23](23-reinvocation-observed.md) reads only this log.

:white_check_mark: **Expect:** `go test ./...` passes, including the run-twice case.

### 2. Get the certificate the `cert-manager` way

A self-signed issuer and a `Certificate`:

```sh
kubectl -n academy-build apply -f - <<'YAML'
apiVersion: cert-manager.io/v1
kind: Issuer
metadata: {name: selfsigned}
spec: {selfSigned: {}}
---
apiVersion: cert-manager.io/v1
kind: Certificate
metadata: {name: academy-mutator}
spec:
  secretName: academy-mutator-tls
  issuerRef: {name: selfsigned, kind: Issuer}
  dnsNames:
    - academy-mutator.academy-build.svc
    - academy-mutator.academy-build.svc.cluster.local
YAML
kubectl -n academy-build get certificate,secret
```

:white_check_mark: **Expect:** the `Certificate` is `READY True`, and the Secret `academy-mutator-tls` exists.

### 3. Deploy and register it

Build, push and deploy the webhook the way you did in [lab 21](21-the-webhook-behind-a-service.md), mounting `academy-mutator-tls`, behind a Service named `academy-mutator`. On the `MutatingWebhookConfiguration`, use this annotation instead of a `caBundle` you computed:

```yaml
metadata:
  annotations:
    cert-manager.io/inject-ca-from: academy-build/academy-mutator
```

Make the webhook run **before** the validating one. That needs no configuration at all. Being able to say *why* is half of this lab.

:white_check_mark: **Expect:** the configuration is accepted, and the pod is `Running`.

:warning: **If `caBundle` stays empty:** `inject-ca-from` takes `namespace/name` of the **Certificate**. Get it wrong and `caBundle` stays empty, which fails as `x509: certificate signed by unknown authority`. That's [a string you've already met](19-change-one-san.md), arriving from a new cause.

### 4. Watch `cainjector` fill in the field

```sh
kubectl get mutatingwebhookconfiguration academy-mutator \
  -o jsonpath='{.webhooks[0].clientConfig.caBundle}' | head -c 40; echo
kubectl -n academy-build logs deploy/academy-mutator | tail
```

:white_check_mark: **Expect:** `caBundle` is filled in within seconds of the `Certificate` becoming ready.

Compare that value with `~/webhook-pki/ca.b64` from [the hand-certed path](17-a-ca-and-a-serving-cert-by-hand.md). With a self-signed issuer the certificate is its own CA, so the bundle is the serving certificate itself. It's a different certificate in the same shape and the same field. **The annotation automated something you can still do by hand in four commands.** That's a very different relationship to a tool than treating it as a black box.

### 5. Create a Pod with no limit

```sh
kubectl -n tenant run nolimit --image=busybox --restart=Never
kubectl -n tenant get pod nolimit -o jsonpath='{.spec.containers[0].resources}{"\n"}'
```

:white_check_mark: **Expect:** the Pod is **created**, with a `64Mi` memory limit, in the same namespace where [stage 1](18-the-webhook-the-apiserver-dials.md) refused it. The validating webhook still runs and still says yes, because by the time it looks, the object meets its rule.

**Why:** two webhooks with no coordination, and a cooperative result that comes straight from the two-phase ordering.

## Gate

[Tier 2](../../strands/build-mechanics.md#gates). Complete and cite this claim:

> **"A mutating webhook's patch is applied to the object before the next mutating webhook sees it, and before any validating webhook sees it (cited to ⟨`file:function`⟩). That's why this webhook needs no configuration to run before the validating one."**

Test it: make the validating webhook log the object it receives, for a while, and check that the added limit is in it.

:white_check_mark: **Expect:** the validating webhook's log shows the `64Mi` limit on the object it was sent.

## Takeaway

> `cert-manager` does the same four `openssl` steps you did by hand, plus the one you can't do by hand: renewal. Mutation always runs before validation, so the two webhooks cooperate without knowing about each other.

## Write down

- [ ] The ordering claim, with its citation.
- [ ] The four `openssl` commands the annotation replaced.
- [ ] One sentence on what `cert-manager` adds that you can't do by hand at all. (Rotation is the answer. *Why* rotation is hard by hand is the sentence.)

## Clean up

Delete the test pods:

```sh
kubectl -n tenant delete pod --all
```

**Keep the mutating webhook, `cert-manager`, and both webhook configurations.** [Reinvocation](23-reinvocation-observed.md) needs both webhooks, and adds a third. **The topology stays.**

??? info "Resource notes"
    `cert-manager` is three Deployments: the controller, the webhook and `cainjector`. Together they use roughly **200–300Mi** on a quiet cluster. Against the 2.0GB margin at `pair` + `forge` 2560MB, that's affordable, and it's the only third-party install in the phase. Check it rather than trusting it:

    ```sh
    kubectl -n cert-manager top pod
    ```

    `kubectl top` needs metrics-server. If it reports `Metrics API not available`, read the memory from the node instead (`crictl stats` on the worker).

    If it's well above 300Mi, the smallest change is to scale `cert-manager-cainjector` to zero **after** `caBundle` has been written. Here the injection happens once, and nothing triggers it again. Record the number either way. It's the kind of figure [the topology strand doesn't have yet](../../strands/lab-topologies.md#unverified).
