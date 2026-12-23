<a id="a-kubectl-plugin"></a>
# A client binary, and why it never gets a stage 2

!!! abstract "At a glance"
    **You will build:** the phase's fourth build-track artifact, `kubectl-whoadmits`, a plugin in `build/03-kubectl-whoadmits/`. It answers *"which admission webhooks and policies would match a write to this resource, in this namespace, by this user?"* It works this out from the cluster's own registration objects, without making the write.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [lab 24](24-matchconditions-stop-the-call.md), which established that matching has three independent layers. The plugin runs on `forge` against `pair`'s API.

## Why this matters

**This artifact has no stage 2, and that's correct, not an omission.** [The artifact table](../../strands/build-mechanics.md#artifact-table) and [the phase file](../../phases/03-api-machinery.md#m3-3) both say so, so you don't have to notice it yourself. It's a client binary. It runs where `kubectl` runs, it's distributed by being on a `PATH`, and there's no deployment step to practise. Every other build artifact in the curriculum ships into a cluster. This one is the control that shows what that step actually was.

Reproducing all three matching layers is what makes the plugin non-trivial. It also gives you a tool that answers "what can block this write?" during an outage, without attempting the write.

## Build

```
build/03-kubectl-whoadmits/
  go.mod
  main.go          flags, kubeconfig loading via genericclioptions
  match.go         the three matching layers
  match_test.go    table test: (config, request) → matched / not, with the reason
```

What it must implement:

1. **Discovery as a plugin.** The file must be named `kubectl-whoadmits`, be executable, and be on `PATH`. Then `kubectl whoadmits` invokes it. Confirm with `kubectl plugin list`, and note what that command does and doesn't check.
2. **Kubeconfig handling through `genericclioptions.ConfigFlags`.** Don't parse `--kubeconfig` yourself. This is the one place the plugin must behave exactly like `kubectl`, including `--context`, `--namespace` and `--as`.
3. **The three matching layers, reproduced faithfully:**
    - `rules`: group, version, resource, operation and scope, including the wildcard forms and the `*/*` case.
    - `namespaceSelector` and `objectSelector`: label selectors, evaluated against the live Namespace object.
    - `matchConditions`: CEL, evaluated against a synthesised `request` object.

    Reproduce the first two. For the third, **report that conditions exist and print them**, without evaluating them, and say in the output that they're unevaluated. A plugin that silently skips a layer is worse than one that admits to it.
4. **Output:** one line per matching configuration, naming the object, the webhook name inside it, its `failurePolicy`, and which layer matched. Then a summary line: how many of the matches are `Fail`. That count is the blast radius.

```sh
kubectl whoadmits pods -n tenant --verb=create --as=system:serviceaccount:tenant:default
```

:white_check_mark: **Expect:** `kubectl plugin list` shows `kubectl-whoadmits`, and the command prints one line per matching webhook plus the `Fail` count.

## Gate

[Tier 2, a falsifiable written claim](../../strands/build-mechanics.md#gates). The claim:

> "My `rules` matcher agrees with the apiserver's, cited to ⟨`file:function`⟩ in `staging/src/k8s.io/apiserver/pkg/admission/plugin/webhook/predicates/rules/rules.go`, including the ⟨named⟩ edge case."

Find at least one real edge case in that matcher. The wildcard handling and the subresource handling (`Matcher.resource` and `splitResource`) are both good hunting. Either reproduce it, or say in your output that you don't.

## Verify from outside

The plugin's answer must agree with what the cluster actually does. You already have the ground truth: both webhooks log every call.

```sh
kubectl whoadmits pods -n tenant --verb=create
kubectl -n academy-build logs deploy/academy-webhook --tail=0 -f &
kubectl -n academy-build logs deploy/academy-mutator --tail=0 -f &
kubectl -n tenant run agree --image=busybox --restart=Never
```

:white_check_mark: **Expect:** the plugin's list and the webhooks that actually logged a call for `agree` are the same set.

Then two cases the plugin should get *right by saying no*:

```sh
kubectl whoadmits pods -n kube-system --verb=create
kubectl whoadmits configmaps -n tenant --verb=create
```

:white_check_mark: **Expect:** `kube-system` is excluded by `namespaceSelector`, and `configmaps` by `rules`. Your output names *which* layer said no, not only that nothing matched.

**Why:** a tool that reports "no match" without the reason is no use during the outage it exists for.

:warning: **Expect to be wrong about at least one wildcard.** `resources: ["*"]` and `resources: ["*/*"]` aren't the same thing. `pods` and `pods/status` are different resources to the matcher. `apiGroups: ["*"]` with `apiVersions: ["v1"]` is legal, and matches more than you'd guess.

## Takeaway

> Matching has three layers, and a tool that explains a match must name the layer. A client binary has no stage 2 because stage 2 is shipping into a cluster.

## Write down

- [ ] The citation and the edge case.
- [ ] One sentence, [which the checklist wants](../../phases/03-api-machinery.md#checklist): why this artifact has no stage 2. Write it in terms of what stage 2 *is*, not what this binary lacks. The useful form is a definition, not an exemption.

## Clean up

```sh
kubectl -n tenant delete pod agree
```

Stop the two background `logs -f` jobs. **Keep the plugin on `PATH`.** [The chaos drill](26-3c1-corrupt-a-cabundle.md) is where it earns its keep, because it answers *"what can currently block this write?"* without attempting the write. The topology stays up.

??? info "Resource notes"
    None. The plugin is a client binary, built and run on `forge`. It adds nothing to the cluster and nothing to the memory ceiling.
