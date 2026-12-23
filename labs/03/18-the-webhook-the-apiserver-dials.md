<a id="the-webhook-the-apiserver-dials"></a>
# Stage 1: the apiserver calls a process you are still editing

!!! abstract "At a glance"
    **You will build:** the phase's first build artifact. It's a validating admission webhook in `build/03-validating-webhook/`, running with `go run` on [`forge`](../../strands/lab-topologies.md#build-guest), and registered with `clientConfig.url`, so a real cluster's apiserver dials it over the lab bridge. Admission is live while you're still editing the code.

    **Before you start:** the CA and serving cert from [lab 17](17-a-ca-and-a-serving-cert-by-hand.md), and the policy from [lab 16](16-a-policy-with-no-webhook.md), whose rule this webhook copies on purpose. You provision [`pair`](../../strands/lab-topologies.md#pair) in this lab. It's the phase's first cluster.

    **Keep it running:** `pair` runs every lab up to and including [lab 41](41-3c5-an-expired-component-certificate.md). The webhook, its configuration and the `tenant` namespace are used by lab 19.

## Why this matters

A webhook you have to build, push and roll out before each test is slow to learn from. Stage 1 keeps the edit-run loop short: save `admit.go`, and the next `kubectl` call hits the new code. [The strand explains why](../../strands/build-mechanics.md#two-stages). This lab is the how. The rule is the same as lab 16's policy, so that [lab 20](20-the-same-rejection-twice.md) can compare the two with the semantics held fixed.

## Setup

### 1. Provision `pair`

Use [the provisioning commands in the strand](../../strands/lab-topologies.md#provision). `ssh hopper` is required, and `just gate` is not optional. Install Kubernetes on the guests yourself, [as in the strand](../../strands/lab-topologies.md#node-baseline-steps), the same way as in [`labs/01/01`](../01/01-provision-and-kubeadm-init.md). That applies to every lab in this phase from here on.

:white_check_mark: **Expect:** `kubectl get nodes` on the control plane shows two `Ready` nodes.

### 2. Make `forge.lab` reachable from the control plane

```sh
ssh zain@10.10.10.130
getent hosts forge.lab || echo '10.10.10.125 forge.lab forge' | sudo tee -a /etc/hosts
nc -vz 10.10.10.125 8443     # expected to fail: nothing is listening yet
```

:white_check_mark: **Expect:** `getent` prints `10.10.10.125 forge.lab`, or `tee` echoes the line it added. `nc` reports `Connection refused`.

:warning: **If you had to add the line**, restart the apiserver container: `sudo crictl stop $(sudo crictl ps -q --name kube-apiserver)`. The kubelet gives a host-network Pod a *copy* of the node's `/etc/hosts` when the container starts, so a running apiserver doesn't see the new line. Without the restart, admission fails later with `no such host`.

### 3. Point `kubectl` on `forge` at `pair`

You run `kubectl` on `forge` from now on, because that's where `~/webhook-pki/` is. This assumes you ran the kubeadm kubeconfig commands on the control plane. Lab 17 already removed the `forge` contexts.

```sh
scp zain@10.10.10.130:.kube/config ~/.kube/config
kubectl get nodes
```

:white_check_mark: **Expect:** the two `pair` nodes, `Ready`.

## Steps

### 1. Write the webhook

```
build/03-validating-webhook/
  go.mod
  main.go          flag parsing, TLS server, one route
  admit.go         the review decode/encode, and the decision
  admit_test.go    table test over AdmissionReview fixtures
```

It must do five things:

1. **Serve HTTPS** on `:8443` with `~/webhook-pki/tls.crt` and `tls.key`, and **one** route, `/validate-pods`. Later labs add routes to this binary, so leave room.
2. **Decode** the request body into an `admission.k8s.io/v1` `AdmissionReview`, and respond with an `AdmissionReview` (same `apiVersion` and `kind`) whose `response.uid` **echoes the request's `request.uid`**.
3. **Decide exactly as [lab 16's policy](16-a-policy-with-no-webhook.md) does:** allow only if every container has `resources.limits.memory`. Deny with a message that names the offending container. The duplicate rule is deliberate. What you're building here is the plumbing, and holding the rule fixed is what makes [lab 20's comparison](20-the-same-rejection-twice.md) mean anything.
4. **Log each call:** path, namespace, object name and decision. [Lab 23](23-reinvocation-observed.md) and [lab 24](24-matchconditions-stop-the-call.md) read nothing but this log.
5. **Take a `--fail-open` flag**, default false, that returns `allowed: true` on any internal error. You won't use it here. [Lab 26](26-3c1-corrupt-a-cabundle.md) is where you'll miss it.

:white_check_mark: **Expect:** `go test ./...` passes.

### 2. Run it on `forge`

Run it in the foreground and keep the terminal:

```sh
cd ~/k8s-academy/build/03-validating-webhook
go run . --tls-cert ~/webhook-pki/tls.crt --tls-key ~/webhook-pki/tls.key --addr :8443
```

:white_check_mark: **Expect:** it starts and listens on `:8443`. Running `nc -vz 10.10.10.125 8443` from the control plane now succeeds.

### 3. Register it with a URL and no Service

From another terminal on `forge`:

```sh
kubectl apply -f - <<YAML
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingWebhookConfiguration
metadata: {name: academy-memlimit}
webhooks:
  - name: memlimit.academy.local
    admissionReviewVersions: ["v1"]
    sideEffects: None
    failurePolicy: Fail
    clientConfig:
      url: https://forge.lab:8443/validate-pods
      caBundle: $(cat ~/webhook-pki/ca.b64)
    rules:
      - apiGroups: [""]
        apiVersions: ["v1"]
        operations: ["CREATE", "UPDATE"]
        resources: ["pods"]
        scope: "Namespaced"
    namespaceSelector:
      matchLabels: {academy: "yes"}
YAML
kubectl create namespace tenant
kubectl label namespace tenant academy=yes
```

:white_check_mark: **Expect:** the configuration, the namespace and the label are all accepted.

### 4. Test three cases

```sh
kubectl -n tenant run nolimit --image=busybox --restart=Never
kubectl -n tenant run withlimit --image=busybox --restart=Never \
  --overrides='{"spec":{"containers":[{"name":"withlimit","image":"busybox","resources":{"limits":{"memory":"32Mi"}}}]}}'
kubectl -n default run elsewhere --image=busybox --restart=Never
```

:white_check_mark: **Expect:**

- `nolimit` is refused: `admission webhook "memlimit.academy.local" denied the request: …` followed by your message.
- `withlimit` is created.
- `elsewhere` is created, and **your log shows no call for it**. The `namespaceSelector` kept it out.

**Why:** check the third case on purpose. A webhook that isn't called and a webhook that allows look the same from the client. In an outage they're completely different.

:warning: **If `kubectl` reports a webhook error and the log on `forge` is silent**, read the error text. The apiserver isn't lying about the network:

- `connection refused`: it reached `forge` but nothing is listening on `:8443`.
- `context deadline exceeded`: it dialled and got no answer in time.
- `no such host`: DNS on the control plane (see Setup step 2).
- `x509: …`: the `caBundle` and the serving cert disagree.

Each has a different fix.

### 5. Measure the edit-run cycle

Change the deny message in `admit.go`, restart `go run`, and time how long until the new message reaches `kubectl`.

:white_check_mark: **Expect:** seconds. That number is the whole argument for stage 1, and [stage 2](21-the-webhook-behind-a-service.md) destroys it.

:warning: **Keep the scope.** Don't add a Service, a Deployment or an image in this lab. Each of those is [stage 2's cost](21-the-webhook-behind-a-service.md). Paying it now removes the thing being taught.

## Gate

[Tier 2, a falsifiable written claim](../../strands/build-mechanics.md#gates). There's no test harness for a webhook, and inventing one isn't the standard. Complete this claim and cite it to a `file:function` under `staging/src/k8s.io/apiserver/pkg/admission/plugin/webhook/`:

> **"An `AdmissionReview` response is matched to its request by `response.uid`, and a mismatched uid is treated as ⟨X⟩."**

Test it: make the webhook return a wrong uid once, and watch what the apiserver does with it.

:white_check_mark: **Expect:** the refusal comes back at once, not after a timeout. The text includes `received invalid webhook response: expected response.uid=…`.

**Why:** the apiserver checks the uid as soon as the response arrives. A wrong uid counts as a failed *call*, not as a denial, so `failurePolicy` decides the outcome. With `Fail` the write is refused. With `Ignore` it would be let through.

## Takeaway

> With `clientConfig.url`, the apiserver dials a process you're still editing. The cluster's write path now depends on that process.

## Write down

- [ ] The three results from step 4.
- [ ] The uid claim with its citation.
- [ ] **The edit-run cycle time** from step 5.

## Clean up

Delete the two pods that were created:

```sh
kubectl -n tenant delete pod withlimit
kubectl -n default delete pod elsewhere
```

Leave the webhook configuration, the `tenant` namespace and the `go run` process up. [Lab 19](19-change-one-san.md) needs all three working before it breaks one. **The topology stays.** `pair` is now the phase's cluster.

??? info "Resource notes"
    [`pair`](../../strands/lab-topologies.md#pair) at 5.0GB plus `forge` at 2560MB is 7.5GB against [the 9.5GB ceiling](../../strands/lab-topologies.md#ceiling), a 2.0GB margin. `go run` re-links on every change, but this artifact is [the 564 MiB shape](../../strands/build-mechanics.md#measurements), not the apiserver. The margin stays comfortable until [`cert-manager` arrives in lab 22](22-the-mutating-webhook-cert-manager-signs.md).
