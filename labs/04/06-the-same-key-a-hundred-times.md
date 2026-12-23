<a id="the-same-key-a-hundred-times"></a>
# Add one key a hundred times, count the reconciles

!!! abstract "At a glance"
    **You will learn:** from `queue.go` alone, before running anything, you can predict exactly how many times a worker is handed a key that was added 100 times while that worker was busy with it. Write the number down first. The queue's two sets make it a single small integer, not "it depends".

    **Before you start:** no topology. This runs on [`forge`](../../strands/lab-topologies.md#build-guest) as a standalone Go program and never contacts an API server. [`pair`](../../strands/lab-topologies.md#pair) is still up from [lab 3](03-sample-controller-against-a-real-cluster.md) and isn't used here.

## Why this matters

[Module 4.2's](../../phases/04-controllers.md#m4-2) first reading question asks how the dirty and processing sets give you de-duplication and single-worker-per-key at once. This lab makes that answer falsifiable. It's also where you cause, once, a real controller bug that has no error message and no metric. [Lab 7](07-the-hot-loop-and-the-backoff-that-hides-it.md) wraps the same queue in a rate limiter.

## Setup

### 1. Make a module for the probe

```sh
mkdir -p ~/probes/workqueue && cd ~/probes/workqueue
go mod init probe && go get k8s.io/client-go@latest
```

:white_check_mark: **Expect:** `go: creating new go.mod: module probe`, then a `go: added k8s.io/client-go v0.…` line among the downloads.

## Steps

### 1. Predict from the source

Read `Add`, `Get` and `Done` in `~/src/kubernetes/staging/src/k8s.io/client-go/util/workqueue/queue.go`. Fill in this table *before* writing the program:

| Scenario | Times `Get` returns that key |
|---|---|
| `Add("a")` ×100, nothing consuming, then one worker starts | |
| `Add("a")` ×100 **while** a worker holds `a` and hasn't called `Done` | |
| `Add("a")` ×100 while a worker holds `a`, and the worker never calls `Done` | |
| `Add("a")`, `Get`, `Done`, `Add("a")` | |

:white_check_mark: **Expect:** four numbers, each justified by a line in `Add`, `Get` or `Done`.

### 2. Write the probe

About 40 lines. One worker goroutine `Get`s, prints, sleeps two seconds, then calls `Done`. The main goroutine adds `a` once so the worker is holding it, then fires 100 `Add`s during the worker's sleep:

```go
q := workqueue.NewTyped[string]()          // older trees: workqueue.New()
q.Add("a")                                  // the worker picks this up and holds it
go func() {
    for {
        k, shut := q.Get()
        if shut { return }
        fmt.Println("GET", k, "len", q.Len())
        time.Sleep(2 * time.Second)
        q.Done(k)
    }
}()
time.Sleep(500 * time.Millisecond)
for i := 0; i < 100; i++ { q.Add("a") }
time.Sleep(6 * time.Second)
```

Wrap it in `package main` with imports for `fmt`, `time` and `k8s.io/client-go/util/workqueue`, then `go run .`.

:white_check_mark: **Expect:** two lines, `GET a len 0` and, two seconds later, `GET a len 0` again.

:warning: **If you see only one `GET`,** check that the first `q.Add("a")` is there. Without it, all 100 adds land before the worker wakes, and you've measured scenario 1 instead.

### 3. Run the other three scenarios

Move the `Done` call or remove it, and move or drop the first `Add`, to reproduce each row of your table.

:white_check_mark: **Expect:**

- **Scenario 1:** one `GET`.
- **Scenario 2:** two `GET`s, not 101.
- **Scenario 3:** **one** `GET`, then silence forever.
- **Scenario 4:** two `GET`s.

**Why:** in scenario 2, the 100 adds arriving while `a` is in the processing set mark it dirty exactly once. `Done` sees it dirty and re-queues it exactly once. In scenario 3 the key is stuck in processing. A worker that forgets `Done` doesn't deadlock the queue; it silently retires one key from it.

The two sets exist because they mean different things: `dirty` is *what needs doing*, `processing` is *what is being done*, and a key in both means work arrived during work. That one structure gives you de-duplication and single-worker-per-key together, which is the answer [module 4.2](../../phases/04-controllers.md#m4-2) asks for.

## Takeaway

> However many times a key is added, it's handed out at most once while it waits and once more after the worker that holds it calls `Done`.

## Write down

- [ ] The four predictions and the four measurements.
- [ ] One sentence on scenario 3's symptom as an on-call engineer would meet it: *one object stops reconciling and everything else is fine.*

??? question "Check yourself"
    Two workers share the queue. Worker 1 holds `a`, and `a` is added again. Can worker 2 pick up `a` before worker 1 calls `Done`?

    ??? success "Answer"
        No. `Add` sees `a` in the processing set, so it marks it dirty but doesn't put it on the queue. Only `Done` moves it back onto the queue. That's the single-worker-per-key guarantee.

## Clean up

Nothing to delete. Keep `~/probes/workqueue/`; [the next lab](07-the-hot-loop-and-the-backoff-that-hides-it.md) edits this same program. The topology stays, untouched.

??? info "Resource notes"
    A ~10MB Go process for a few seconds. Nothing else.
