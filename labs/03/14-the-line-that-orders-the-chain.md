<a id="the-line-that-orders-the-chain"></a>
# The two-method guarantee, cited and then watched

!!! abstract "At a glance"
    **You will build:** a `file:line` citation for "all mutating admission finishes before any validating admission starts" that a hostile reader could check, plus a log from your own apiserver showing every plugin in the order it ran. [Objective 2](../../phases/03-api-machinery.md#objectives) and [gate condition 2](../../phases/03-api-machinery.md#gate) both want this, without notes.

    **Before you start:** `forge` only, with [the apiserver from lab 5](05-hand-start-an-apiserver.md) running and [the instrumented tree from lab 8](08-the-order-of-calls-in-create-go.md). No topology.

## Why this matters

[Lab 13's metrics](13-toggle-a-built-in-plugin.md) showed the `admit`/`validate` split without explaining it. The obvious place to cite the ordering rule is `admission/chain.go`. The obvious place is wrong, and finding the honest citation is the exercise. A citation that sounds right and one that survives checking are different things.

## Steps

### 1. Read `chain.go` completely

It's short: `staging/src/k8s.io/apiserver/pkg/admission/chain.go`. Answer from the code, not from prose about it:

- What concrete type is `chainAdmissionHandler`, and what does its `Admit` method loop over?
- What does its `Validate` method loop over?
- **Where in this file does it say that every `Admit` call finishes before any `Validate` call starts?**

:white_check_mark: **Expect:** two independent loops over the same slice of handlers. Nothing in the file forces one loop to finish before the other starts.

### 2. Follow the guarantee to where it actually lives

`staging/src/k8s.io/apiserver/pkg/admission/interfaces.go` names the interfaces. The caller that invokes both methods is in the handler path you mapped in [lab 8](08-the-order-of-calls-in-create-go.md). Produce **one** `file:line` that is the guarantee. Say in one sentence why the other candidates aren't it.

:white_check_mark: **Expect:** the citation is in the caller, not in `chain.go`. The honest sentence has the shape *"`chain.go` gives you two phases; `<caller>:<line>` is what orders them."*

### 3. Check the line at your recorded sha

Use the file you cited, the way [P2's archaeology standard](../../strands/source-archaeology.md#drills) requires:

```sh
cd ~/src/kubernetes
F=<the file you cited>; L=<line>
sed -n "${L}p" "$F"
git log -1 --format='%h %cd %s' --date=short -L "$L,$L:$F"
```

:white_check_mark: **Expect:** the line prints, and `git log` names the commit that last touched it.

### 4. Make the order visible

The chain doesn't hold plugins directly. Each one is wrapped in a metrics decorator, so `%T` of a handler would print `*metrics.pluginHandlerWithMetrics` every time. Unwrap it. Add `fmt`, `reflect` and `k8s.io/klog/v2` to the imports in `chain.go`, add this helper:

```go
// academyName unwraps the metrics decorator so the log shows the plugin's own type.
func academyName(h Interface) string {
	if v := reflect.Indirect(reflect.ValueOf(h)); v.Kind() == reflect.Struct {
		if f := v.FieldByName("Interface"); f.IsValid() {
			return fmt.Sprintf("%T", f.Interface())
		}
	}
	return fmt.Sprintf("%T", h)
}
```

and one log line inside each loop, just before the plugin is called:

```go
klog.Infof("ACADEMY chain-admit %s %s %s", a.GetOperation(), a.GetResource().Resource, academyName(handler))
klog.Infof("ACADEMY chain-validate %s %s %s", a.GetOperation(), a.GetResource().Resource, academyName(handler))
```

Rebuild with lab 5's `go build` command, restart the apiserver with the same flags, and create one Pod:

```sh
kubectl --context=admin run chain --image=busybox --restart=Never
grep 'ACADEMY chain-' /tmp/apiserver.log | grep 'CREATE pods' | sed 's/.*ACADEMY //'
```

:white_check_mark: **Expect:** every `chain-admit` line comes before the first `chain-validate` line. They're not interleaved and not paired per plugin. Types such as `*serviceaccount.Plugin` and `*lifecycle.Lifecycle` name the plugins.

**Why:** this log is the only form of the rule that isn't somebody's assertion. The `grep 'CREATE pods'` matters: the apiserver keeps writing its own leases, and those requests go through admission too.

### 5. Compare with the metrics

Some plugin types appear in the `admit` list and again in the `validate` list. Check them against [lab 13's metrics](13-toggle-a-built-in-plugin.md).

:white_check_mark: **Expect:** the same set of plugins, for the same reason: one plugin implementing both interfaces, called once in each phase.

## Takeaway

> `chain.go` gives you two phases. The caller that runs them one after the other is what orders them.

## Write down

- [ ] The citation, and the sentence about why the other candidates aren't it.
- [ ] The plugin order from the log.

[Gate condition 2](../../phases/03-api-machinery.md#gate) asks for this without notes, so write it the way you'd say it out loud.

## Clean up

```sh
kubectl --context=admin delete pod chain
```

Keep the two `ACADEMY chain-` log lines and the helper in the tree. They're cheap, and [lab 23](23-reinvocation-observed.md) reads them again. **The apiserver and etcd stay up.** No topology is up.
