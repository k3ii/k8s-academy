<a id="3c1-corrupt-a-cabundle"></a>
# 3.C1 — a flipped byte that blocks the write that would fix it

!!! abstract "At a glance"
    **You will learn:** corrupting one byte of `caBundle` on a `failurePolicy: Fail` webhook causes an outage you can diagnose from the apiserver log alone. If the webhook also matches the namespace its own Deployment lives in, the repair is blocked too. You'll name the escape hatch before you flip the byte.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [lab 25](25-a-kubectl-plugin.md), with `kubectl-whoadmits` on `PATH`. You need [lab 24's](24-matchconditions-stop-the-call.md) `academy-build` exclusion in place (you remove it on purpose here), and [the two `x509` strings from lab 19](19-change-one-san.md).

## Why this matters

A broken admission webhook can wedge every write, including the one that would fix it. You'll see exactly which writes are blocked and which aren't, and why. This drill **originates in this phase** and is [borrowed by the chaos strand](../../strands/chaos.md#borrowed-drills). The mechanism lives here.

## Setup

### 1. Write the escape hatch down first

Before touching anything, write the three ways out, in the order you'd try them. Keep the note somewhere that isn't the cluster:

1. Delete the `ValidatingWebhookConfiguration`. It's a cluster-scoped object, and nothing about a broken webhook stops you deleting its own registration.
2. Narrow it. Add back a `namespaceSelector` or `matchConditions` exclusion, so the repair path isn't intercepted.
3. Set `failurePolicy` to `Ignore`.

All three are edits to an `admissionregistration.k8s.io` object. The apiserver **never sends those objects to any webhook**, whatever the webhook's `rules` say. `ValidatingWebhookConfiguration`, `MutatingWebhookConfiguration` and the admission policy types are exempt (`IsExemptAdmissionConfigurationResource` in `webhook/predicates/rules/rules.go`). Even a webhook with `*` on `*` can always be deleted or narrowed this way.

**Why:** so this hatch always exists, but it isn't enough. Clusters die this way because the webhook intercepts the **Pods that would bring it back**, its own or the system's. A fixed configuration is no use if the webhook's own Deployment can't create a pod.

### 2. Remove your own protection

Now take the sharp version seriously:

- Remove **all** the `matchConditions` from `academy-memlimit`, including the `academy-build` exclusion from lab 24.
- Set `namespaceSelector: {}`, so the webhook matches every namespace, its own included.

**Why:** lab 24's first condition excludes `system:serviceaccount:kube-system:*`. On kubeadm, the ReplicaSet controller creates pods under that identity. While that condition stays, no controller-created pod is ever sent to the webhook, and step 3 below wouldn't block anything.

## Steps

### 1. Corrupt one byte

Record the good bundle's length, then change one character in the middle of it:

```sh
kubectl get validatingwebhookconfiguration academy-memlimit \
  -o jsonpath='{.webhooks[0].clientConfig.caBundle}' > /tmp/good.b64
wc -c /tmp/good.b64
python3 - <<'PY' > /tmp/bad.b64
b = open('/tmp/good.b64').read().strip()
i = len(b)//2
c = 'A' if b[i] != 'A' else 'B'
print(b[:i] + c + b[i+1:], end='')
PY
wc -c /tmp/bad.b64
kubectl patch validatingwebhookconfiguration academy-memlimit --type=json \
  -p "[{\"op\":\"replace\",\"path\":\"/webhooks/0/clientConfig/caBundle\",\"value\":\"$(cat /tmp/bad.b64)\"}]"
```

:white_check_mark: **Expect:** both files are the same length, and the patch is accepted. Nothing validates `caBundle` on a webhook configuration.

### 2. Diagnose from the apiserver log only

Start a clock, then:

```sh
kubectl -n tenant run casualty --image=busybox --restart=Never
ssh zain@10.10.10.130 'sudo crictl logs $(sudo crictl ps -q --name kube-apiserver) 2>&1 | tail -20'
```

:white_check_mark: **Expect:** `casualty` is refused with `failed calling webhook "memlimit.academy.local"`. The log shows one of two causes:

- `x509: certificate signed by unknown authority`, if the changed bytes still parse as a certificate.
- A CA parse error, such as `unable to parse bytes as PEM block` or `failed to parse certificate`, if they don't. This comes from client-go building the trust pool, before any connection is made.

**Why:** base64 maps four characters to three bytes, so one changed character can break the certificate's structure, or only change its contents. Record which you got. Compare both `wc -c` numbers with the one from [lab 17](17-a-ca-and-a-serving-cert-by-hand.md), to prove it was a flip and not a truncation.

If you got `unknown authority`, it's the same string [the wrong-CA certificate produced in lab 19](19-change-one-san.md), from a third, separate cause. **Three causes, one string.** The log tells you *the trust relationship is broken*, not *which side of it you broke*.

### 3. Try the reflex repairs

Try these in order, and note which ones are blocked:

```sh
kubectl -n academy-build rollout restart deploy/academy-webhook
kubectl -n academy-build delete pod -l app=academy-webhook
kubectl -n academy-build scale deploy/academy-webhook --replicas=2
kubectl -n academy-build get pods
kubectl -n academy-build get events --field-selector reason=FailedCreate
```

:white_check_mark: **Expect:** each `kubectl` command is *accepted*, but no new webhook pod appears. The events show the ReplicaSet controller's `FailedCreate`, naming `memlimit.academy.local`. After the delete, the webhook has **no** pods at all.

**Why:** everything that needs a new Pod is blocked: the rollout restart, the delete (the replacement can't be created) and the scale. The edits to the Deployment and the delete itself aren't intercepted, because the webhook's rules only match `CREATE` and `UPDATE` on pods. The block shows up in the controller, not in your terminal. Once no pod is left, the apiserver's error changes from `x509` to a connection error. Your outage just got worse, and its symptom changed.

### 4. Re-apply the good bundle

```sh
kubectl patch validatingwebhookconfiguration academy-memlimit --type=json \
  -p "[{\"op\":\"replace\",\"path\":\"/webhooks/0/clientConfig/caBundle\",\"value\":\"$(cat /tmp/good.b64)\"}]"
```

:white_check_mark: **Expect:** accepted at once.

**Why:** it's a write to a `ValidatingWebhookConfiguration`, and those are never sent to a webhook. That asymmetry is the whole escape-hatch argument. Having it in your hands, not in a paragraph, is why this drill exists. But with no webhook pods left, `FailedCreate` continues: a correct `caBundle` can't reach a webhook that isn't running.

### 5. Recover

Use whichever hatch from setup step 1 you reach for first. Check what's still able to block the repair before you try it:

```sh
kubectl whoadmits pods -n academy-build --verb=create
kubectl get validatingwebhookconfiguration academy-memlimit -o jsonpath='{.webhooks[0].failurePolicy}{"\n"}'
```

:white_check_mark: **Expect:** after the hatch, the webhook's pods are created again and `casualty` can be created. Stop the clock.

**Why:** `kubectl whoadmits` earns its keep here. It answers *"what would block this?"* without attempting the write. During an outage, that's the difference between a diagnosis and another failed command.

## Takeaway

> A broken `Fail` webhook can block the Pods that would repair it. Its own configuration is always editable, because webhook configurations are never sent to webhooks. Know that hatch before you need it.

## Write down

- [ ] The apiserver log line.
- [ ] The four-row repair table: attempted, blocked?, why.
- [ ] Which hatch you used, and how long the whole thing took.
- [ ] The sentence [the phase file's chaos section asks for](../../phases/03-api-machinery.md#chaos): why a broken admission webhook can wedge *every* write, including the one that fixes it.
- [ ] Add the third cause to [the running list of identical-looking failures](04-mis-sign-a-client-cert.md). It now has five entries, and one of the strings appears three times.

??? question "Check yourself"
    A webhook has `rules` of `*` on `*` and is broken. Can you still delete its `ValidatingWebhookConfiguration`?

    ??? success "Answer"
        Yes. The apiserver never sends webhook configurations or admission policy objects to webhooks, whatever the rules say. What a `*` webhook does block is everything else, including the Pods that would restart it.

## Clean up

1. Restore the good `caBundle` from `/tmp/good.b64`, if you haven't already.
2. Restore all three `matchConditions` from lab 24, including the `academy-build` exclusion, and the `academy: "yes"` `namespaceSelector`.
3. Scale `academy-webhook` back to its original replica count.
4. Delete `/tmp/good.b64` and `/tmp/bad.b64`.
5. Confirm the webhook admits and denies correctly again. Delete any pods you created.

The topology stays up. [The CRD module](27-a-two-version-crd.md) continues on it. Both webhooks stay up, because [the conversion webhook](28-the-conversion-webhook.md) is deployed beside them.
