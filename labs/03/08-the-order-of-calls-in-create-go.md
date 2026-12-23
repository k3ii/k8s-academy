<a id="the-order-of-calls-in-create-go"></a>
# Where validating admission is actually called from

!!! abstract "At a glance"
    **You will learn:** `createHandler` doesn't call the validating admission chain. It builds a validation function and passes it to `storage.Create`, which calls it. Mutating admission *is* called directly by the handler, before the request reaches storage. So the two halves of admission aren't two calls at the same level. A trace that draws them that way shows a sequence, not a call graph.

    **Before you start:** no topology. You need `forge` and [the apiserver from lab 5](05-hand-start-an-apiserver.md), which you're about to rebuild with log lines added.

    **Keep it running:** keep the instrumented tree. [Lab 23](23-reinvocation-observed.md) and [lab 30](30-how-a-crd-gets-its-storage.md) add to it.

## Why this matters

This answers [module 3.1's entry-point question](../../phases/03-api-machinery.md#m3-1). The five points you log here become the backbone of [the capstone trace](45-the-capstone-trace.md), which is graded on whether its citations survive a hostile check. *"Validating admission is called by the handler"* is a citation that won't survive. This lab is where you find that out, cheaply.

## Setup

### 1. Give `default` a ServiceAccount

The `ServiceAccount` admission plugin refuses a pod whose ServiceAccount doesn't exist, and no controller-manager is running to create one:

```sh
kubectl --context=admin create serviceaccount default
```

:white_check_mark: **Expect:** `serviceaccount/default created`. It stays for the rest of the phase, and [lab 11](11-the-node-authorizer-graph.md) relies on it.

## Steps

### 1. Predict the order

Before you touch anything, **write down** the order in which these five things happen for one `kubectl create -f pod.yaml`, and *which function calls which*:

- the request body is decoded into an object
- the mutating admission chain runs
- `strategy.Validate` runs
- the validating admission chain runs
- a key appears in etcd

:white_check_mark: **Expect:** a numbered list with a caller named for each item.

### 2. Read the handler

Read the `createHandler` function in `staging/src/k8s.io/apiserver/pkg/endpoints/handlers/create.go`, and answer two questions:

- Which expression builds the thing that will run validating admission, and what type does it return?
- Which argument of the `r.Create` call does it fill?

Then read `BeforeCreate` in `staging/src/k8s.io/apiserver/pkg/registry/rest/create.go`, and `Create` in `staging/src/k8s.io/apiserver/pkg/registry/generic/registry/store.go`. Find the line that calls that argument.

:white_check_mark: **Expect:**

- It isn't stored in a named variable. Inside the `requestFunc` closure, `rest.AdmissionToValidateObjectFunc(admit, admissionAttributes, scope)` is passed straight in as the fourth argument of `r.Create(ctx, name, obj, …, options)`. It returns a `rest.ValidateObjectFunc`.
- Mutating admission (`mutatingAdmission.Admit`) is called in the handler, inside the `FinishRequest` closure, just before `requestFunc()`.
- `Store.Create` calls `rest.BeforeCreate` (which runs `strategy.Validate`), then `createValidation(...)`, then `e.Storage.Create`.

### 3. Add five log lines

Add one `klog.Infof` at each of the five points, tagged so they sort:

```go
klog.Infof("ACADEMY 1-decoded %T", obj)
klog.Infof("ACADEMY 2-mutating-admission-returned")
klog.Infof("ACADEMY 3-strategy-validate")
klog.Infof("ACADEMY 4-createValidation-invoked")
klog.Infof("ACADEMY 5-storage-write")
```

Put each one in the file that owns that event, not all in one file. Which file each event belongs to is the point of the lab. For point 4, put the line inside the function that `AdmissionToValidateObjectFunc` returns.

:white_check_mark: **Expect:** `git -C ~/src/kubernetes diff --stat` shows edits in three files.

### 4. Rebuild and restart

```sh
cd ~/src/kubernetes && GOGC=50 go build -gcflags=all="-N -l" -o ~/kube-apiserver ./cmd/kube-apiserver
pkill -f 'kube-apiserver --etcd-servers' ; sleep 2
# restart with the same flag block as before
```

Restart with [lab 6's](06-a-url-becomes-a-requestinfo.md) command, so the audit log stays on.

:white_check_mark: **Expect:** the build finishes with no output, and `kubectl --context=admin get ns` works again.

:warning: **If the build fails** in a directory you didn't edit, it's usually a missing or mistyped import in one of your edits. All of them are in `staging/` packages. `go build ./staging/src/k8s.io/apiserver/...` narrows it down fast.

### 5. Send one create through it

```sh
kubectl --context=admin run trace --image=busybox --restart=Never -- sleep 3600
grep ACADEMY /tmp/apiserver.log
git -C ~/src/kubernetes diff --stat          # the instrumentation, as a patch
```

:white_check_mark: **Expect:** five lines, in numeric order.

**Why:** that's the boring half. The interesting half is the **stack**, not the sequence.

### 6. Print the stack at point 4

Change point 4 so it also prints the stack (add `runtime/debug` to that file's imports), then rebuild and restart as in step 4. Delete `trace` and run step 5's `kubectl run` again:

```go
klog.Infof("ACADEMY 4-createValidation-invoked\n%s", debug.Stack())
```

:white_check_mark: **Expect:** the caller of point 4 is inside the generic store's `Create`, *below* the handler in the stack. It isn't the handler itself.

**Why:** that is the claim. If your prediction had validating admission as a sibling of `storage.Create`, this is where it's corrected.

## Takeaway

> Mutating admission is a call the handler makes. Validating admission is a callback that storage makes.

## Write down

- [ ] The five-point ordered list, each with the `file:function` it happens in.
- [ ] **One sentence stating which pairs are sequential calls, and which is a nested callback.**

This is the skeleton [the capstone](45-the-capstone-trace.md) fills in with line numbers. It's the phase's most reused note.

## Clean up

```sh
kubectl --context=admin delete pod trace
```

**Keep the instrumented tree.** You can `git stash` it if you want a clean checkout for reading, but [lab 23](23-reinvocation-observed.md) and [lab 30](30-how-a-crd-gets-its-storage.md) both add to it. The apiserver and etcd stay up. No topology is up.
