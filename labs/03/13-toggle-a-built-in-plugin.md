<a id="toggle-a-built-in-plugin"></a>
# Defaults that appear and vanish with one flag

!!! abstract "At a glance"
    **You will learn:** several fields you always see on a Pod aren't schema defaults. Admission plugins write them, and turning one plugin off makes them stop appearing. The apiserver's own metrics tell you which plugins ran for your request.

    **Before you start:** `forge` only, with [the apiserver from lab 5](05-hand-start-an-apiserver.md) running and the `default` ServiceAccount from [lab 12](12-what-a-strategy-decides.md). No topology.

## Why this matters

[Lab 7](07-rejected-at-authorization-not-admission.md) claimed a plugin hadn't run. This lab gives you the counter that proves it. It also makes [module 3.2's opening claim](../../phases/03-api-machinery.md#m3-2) concrete: admission is just a function, and you can switch one off. A field missing from a stored object can mean the user didn't set it, or that a plugin isn't running. You need to be able to tell which.

## Steps

### 1. Find out what's on

Read `pkg/kubeapiserver/options/plugins.go`. It separates *registered* plugins (`AllOrderedPlugins`) from *enabled by default* (`DefaultOffAdmissionPlugins` builds the default-on set). Answer: which plugins are on by default, and which of those mutate?

Then check your answer against what the running apiserver loaded:

```sh
grep 'admission controller(s) successfully in the following order' /tmp/apiserver.log
```

:white_check_mark: **Expect:** two lines, one listing the mutating plugins and one the validating plugins, in chain order. `ServiceAccount`, `LimitRanger` and `DefaultTolerationSeconds` are in the mutating line. Some names appear in both lines.

### 2. Create a plain Pod and find the fields nobody typed

```sh
kubectl --context=admin create -f - <<'YAML'
apiVersion: v1
kind: Pod
metadata: {name: defaults, namespace: default}
spec:
  containers: [{name: c, image: busybox}]
YAML
kubectl --context=admin get pod defaults -o yaml \
  | grep -E 'serviceAccount|volumeMounts|volumes|projected|tolerations' -A3
```

:white_check_mark: **Expect:**

- `serviceAccountName: default`.
- A projected volume named `kube-api-access-…` that you didn't ask for.
- A `volumeMount` at `/var/run/secrets/kubernetes.io/serviceaccount`.
- Two `tolerations` for `not-ready` and `unreachable` with `tolerationSeconds: 300`.

**Why:** the first three are all written by one plugin, `ServiceAccount`. The tolerations come from a second one, `DefaultTolerationSeconds`.

### 3. Read the admission metrics

```sh
kubectl --context=admin get --raw /metrics \
  | grep '^apiserver_admission_controller_admission_duration_seconds_count' \
  | grep 'operation="CREATE"'
```

:white_check_mark: **Expect:** one series per plugin, operation and `rejected` value, with a `type` label of `admit` or `validate`. Some plugins appear under both types.

**Why:** a plugin that implements both interfaces isn't two plugins. It's called once in the mutating phase and once in the validating phase.

### 4. Turn the ServiceAccount plugin off

Stop the apiserver and start it again with the same flags as before (lab 5's command plus the audit flags from lab 6), adding:

```
--disable-admission-plugins=ServiceAccount
```

Then create the same Pod under a new name:

```sh
pkill -f 'kube-apiserver --etcd-servers'     # then restart with the extra flag
kubectl --context=admin create -f - <<'YAML'
apiVersion: v1
kind: Pod
metadata: {name: nosa, namespace: default}
spec:
  containers: [{name: c, image: busybox}]
YAML
kubectl --context=admin get pod nosa -o jsonpath='{.spec.serviceAccountName}{"\n"}'
```

:white_check_mark: **Expect:** an empty line. `nosa` has no `serviceAccountName`, no token volume and no mount. There's no error and no warning, and a container in it would never get a token.

**Why:** this is also the plugin that refused Pods before you created the `default` ServiceAccount in lab 12. With it off, nothing checks that the ServiceAccount exists.

### 5. Turn on a plugin that's off by default

Restart once more. Remove `--disable-admission-plugins` and add:

```
--enable-admission-plugins=AlwaysPullImages
```

Create a Pod that asks for `IfNotPresent` explicitly. Use a tagged image: for an untagged or `:latest` image, `imagePullPolicy` already defaults to `Always`, which would hide what the plugin does.

```sh
kubectl --context=admin create -f - <<'YAML'
apiVersion: v1
kind: Pod
metadata: {name: pullalways, namespace: default}
spec:
  containers: [{name: c, image: "busybox:1.36", imagePullPolicy: IfNotPresent}]
YAML
kubectl --context=admin get pod pullalways -o jsonpath='{.spec.containers[0].imagePullPolicy}{"\n"}'
kubectl --context=admin get --raw /metrics | grep 'admission_controller_admission_duration_seconds_count' | grep -c 'type="admit"'
```

:white_check_mark: **Expect:**

- `Always`. The plugin overwrote the value you set.
- `ServiceAccount` and the other default plugins still show up in the metrics.

**Why:** a mutating plugin can overwrite an explicit user choice, not just fill in a blank. Keep that in mind before [you write one](22-the-mutating-webhook-cert-manager-signs.md).

:warning: **`--enable-admission-plugins` and `--disable-admission-plugins` both change the default list. Neither replaces it.** Enabling `AlwaysPullImages` doesn't turn everything else off. If you expected it to, the metrics show you otherwise.

## Takeaway

> A field absent from a stored object may mean the user didn't set it, or may mean a plugin isn't running.

That ambiguity is why the admission metric exists.

## Write down

- [ ] The three fields the `ServiceAccount` plugin writes.
- [ ] The metric name, and the values of its `type` label.
- [ ] The takeaway sentence above, in your own words.

## Clean up

```sh
kubectl --context=admin delete pod defaults nosa pullalways
```

Restart the apiserver with both plugin flags **removed**, so the default set is back for the rest of the phase. Create a fresh Pod to check that `serviceAccountName: default` is back, then delete it. **The apiserver and etcd stay up.** No topology is up.
