<a id="five-log-lines-five-stages"></a>
# One log line per stage, and the order they fire in

!!! abstract "At a glance"
    **You will build:** a patched `sample-controller` that prints one line at each of the five stages in your [drawing](01-draw-it-before-you-read-it.md), and an annotated log excerpt covering one `Foo` from creation to reconciled, with the stage names in the margin.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), with [the controller from lab 3](03-sample-controller-against-a-real-cluster.md) still running on [`forge`](../../strands/lab-topologies.md#build-guest) and `example-foo` in place.

    **Keep it running:** the patched controller and `/tmp/trace.log`, for [lab 5](05-stomp-it-back.md).

## Why this matters

The excerpt turns your drawing from a diagram you copied into a sequence you have watched. It also shows something the drawing doesn't: one create doesn't produce one pass through the pipeline. A controller reacts to its own writes, and that's normal. What makes it safe is the idempotency rule from [lab 1](01-draw-it-before-you-read-it.md).

## Steps

Work in `~/src/kubernetes/staging/src/k8s.io/sample-controller`, in both sessions.

### 1. Add five tagged log lines

Stop the controller with `Ctrl-C`. In `controller.go`, add one log call per stage, tagged so you can `grep` it out of the noise. `klog.Infof` works; so does `logger.Info` with the tag as the message. Put each where the stage *acts*, not where it's constructed:

| Tag | Where it goes |
|---|---|
| `STAGE/watch` | the informer's event handler for `Foo`, on add |
| `STAGE/enqueue` | immediately after the key is added to the workqueue, printing the key |
| `STAGE/dequeue` | in the worker, immediately after `Get`, printing the key and the queue length |
| `STAGE/read` | immediately after the lister returns, printing the object's `resourceVersion` |
| `STAGE/write` | immediately after each API call the reconcile makes, printing verb and target |

:white_check_mark: **Expect:** five tags placed. `STAGE/enqueue` in `enqueueFoo`, `STAGE/dequeue` in `processNextWorkItem`, `STAGE/read` and `STAGE/write` in `syncHandler` and `updateFooStatus`.

**Why:** `STAGE/watch` is the one that needs looking for. The handler for `Foo` and the handler for `Deployment` (`handleObject`) are different functions, and only the `Foo` one is on the path you're tracing. Its `AddFunc` is `controller.enqueueFoo` directly, so wrap it in a small func that logs and then calls `enqueueFoo`.

### 2. Rebuild and restart

In the first session:

```sh
go build -o ~/sample-controller . && ~/sample-controller -kubeconfig=$HOME/.kube/config -v=2 2>&1 | tee /tmp/trace.log
```

:white_check_mark: **Expect:** the same startup lines as lab 3, now with one `STAGE/` pass for `default/example-foo` once workers start.

### 3. Drive one object through it

In the second session:

```sh
kubectl delete foo example-foo; sleep 3; kubectl apply -f artifacts/examples/example-foo.yaml
```

:white_check_mark: **Expect:** `foo.samplecontroller.k8s.io "example-foo" deleted`, then `foo.samplecontroller.k8s.io/example-foo created`, and a burst of `STAGE/` lines in the first session.

### 4. Cut the excerpt

```sh
grep -n 'STAGE/' /tmp/trace.log | tail -40
```

:white_check_mark: **Expect:** the counts don't match. One creation doesn't produce one of each:

- `STAGE/watch` fires **once**, for the add.
- `STAGE/write` fires twice on the first pass: create the `Deployment`, then update the `Foo`'s status.
- `STAGE/enqueue` then fires *again*, several times, triggered by the controller's own writes. The `Deployment` it just created is an object it watches, and so are that Deployment's status changes and the `Foo` status it just wrote.
- `STAGE/dequeue` and `STAGE/read` follow, fewer times than `STAGE/enqueue`. The later passes create nothing, but each one still logs a `STAGE/write`: `updateFooStatus` is called on every pass.
- After that, one quiet pass every 30 seconds.

**Why:** the later status writes change nothing. The API server doesn't store a write that changes nothing, so it makes no new `resourceVersion` and no watch event, and the chain stops. The 30-second passes are the informer factories' resync period (`time.Second*30` in `main.go`), which re-delivers every `Foo` to `UpdateFunc`.

:warning: **If `STAGE/write` fires back-to-back and `STAGE/read` shows a new `resourceVersion` every time,** the controller is writing something that differs on each pass, such as a timestamp or a re-ordered list. That's a hot loop with a slow fuse. [Lab 7](07-the-hot-loop-and-the-backoff-that-hides-it.md) builds the fast version of the same bug on purpose.

## Takeaway

> A controller reacting to its own writes is normal. The second pass must be a no-op, computed rather than remembered.

That reaction is the shape of every controller in the tree, and the idempotency rule from lab 1 is what keeps it finite.

## Write down

- [ ] The annotated excerpt in `journal/04-controllers.md`: the tag order down the left and, beside each, the file and line you put it on.
- [ ] The reconcile count for one create.

## Clean up

Keep the patched binary and `/tmp/trace.log`; delete nothing. The topology stays, and [the next lab](05-stomp-it-back.md) needs this controller running.

??? info "Resource notes"
    Nothing new. One more `go build` on `forge`, which is [well inside](../../strands/build-mechanics.md#measurements) what the guest carries.
