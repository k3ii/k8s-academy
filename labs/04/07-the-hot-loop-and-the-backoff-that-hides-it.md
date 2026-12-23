<a id="the-hot-loop-and-the-backoff-that-hides-it"></a>
# The gap between retries, measured against the limiter that sets it

!!! abstract "At a glance"
    **You will learn:** the gaps between retries of a key that always fails aren't arbitrary. You can read the sequence off `default_rate_limiters.go`, predict the first eight gaps in milliseconds, and measure them to within a few milliseconds. Then you produce the hot loop by changing one method call, and name the symptom an operator would see.

    **Before you start:** no topology; [`forge`](../../strands/lab-topologies.md#build-guest) only. You need the probe program from [lab 6](06-the-same-key-a-hundred-times.md), on the same queue. This lab adds the delaying and rate-limiting wrappers around it.

## Why this matters

[Module 4.2](../../phases/04-controllers.md#m4-2) asks what a broken controller looks like when its rate limiter is wrong, and how you'd recognise the hot loop. Here you measure the right behaviour first, then break it on purpose. [Lab 18](18-forget-to-requeue.md) is the mirror image: retries that are *too few* rather than too many.

## Steps

### 1. Read the default limiter

Read the constructor most controllers use, and the two limiters it composes:

```sh
cd ~/src/kubernetes && git grep -n 'func DefaultTypedControllerRateLimiter\|ItemExponentialFailureRateLimiter\|BucketRateLimiter' \
  -- staging/src/k8s.io/client-go/util/workqueue/default_rate_limiters.go
```

Answer two questions in writing before running anything:

- **What are the base delay and the max delay?**
- **Which of the two composed limiters wins for a single key failing on its own?** This one catches people. The per-item limiter and the overall bucket limiter are combined by taking one of them, and which one isn't a guess.

:white_check_mark: **Expect:**

- `DefaultTypedControllerRateLimiter` returns `NewTypedMaxOfRateLimiter` of two limiters: a per-item exponential one with base `5*time.Millisecond` and max `1000*time.Second`, and a bucket of `rate.Limit(10)` with burst `100`.
- For one failing key, the **per-item limiter wins**. "Max of" takes the longer delay, and the bucket's 100-token burst returns zero delay for a lone key.

**Why:** the bucket only matters when many keys fail at once. It caps the *overall* retry rate at 10 per second after the burst is spent.

:warning: **`sample-controller` doesn't call this constructor.** Its `NewController` builds the same max-of with the same per-item numbers, but a `50` qps, `300` burst bucket. Your own operator will copy one or the other, so know which.

### 2. Predict the first eight gaps

:white_check_mark: **Expect:** eight numbers in milliseconds, written down before step 3.

### 3. Measure them

Change the lab 6 probe to use a rate-limiting queue, and make the worker always fail:

```go
q := workqueue.NewTypedRateLimitingQueue(workqueue.DefaultTypedControllerRateLimiter[string]())
q.Add("a")
last := time.Now()
for i := 0; i < 9; i++ {
    k, _ := q.Get()
    fmt.Printf("%2d  +%v  requeues=%d\n", i, time.Since(last).Round(time.Millisecond), q.NumRequeues(k))
    last = time.Now()
    q.AddRateLimited(k)      // the failure path
    q.Done(k)
}
```

:white_check_mark: **Expect:** line `0` is the first `Get`, at about `+0s`. Lines `1`–`8` are the eight gaps: about `5ms`, `10ms`, `20ms`, `40ms`, `80ms`, `160ms`, `320ms`, `640ms`, with `requeues` counting `1` to `8`.

**Why:** a doubling sequence starting at the base delay, which would be capped at the maximum much later. The measured gaps run slightly long, never short. The delaying queue's timer fires no earlier than the delay, but it can fire later.

### 4. Build the hot loop

Replace `q.AddRateLimited(k)` with `q.Add(k)`, the line a tired person writes because it's shorter. Run it for two seconds with a counter:

```go
n, end := 0, time.Now().Add(2*time.Second)
for time.Now().Before(end) {
    k, _ := q.Get()
    n++
    q.Add(k)                 // the bug
    q.Done(k)
}
fmt.Println("iterations", n)
```

:white_check_mark: **Expect:** millions of iterations in two seconds; at the very least hundreds of thousands.

**Why:** what matters is how it looks from outside the process. **The API server sees a client hammering one object, and the controller's logs say the same true thing over and over.** There's no error, nothing is down, and the object simply never becomes correct. The two symptoms to name are *CPU on the controller* and *request rate on one resource*. The second one lands in [P3's](../../phases/03-api-machinery.md#m3-5) flow-control machinery, as a priority level filling up with your own traffic.

:warning: **Don't run this version against a real API server.** It's a load generator.

## Takeaway

> A failing key backs off 5ms, 10ms, 20ms… because `AddRateLimited` asks the limiter. Drop that one call and the backoff disappears, and nothing reports an error.

One more thing your own operator will need: `NumRequeues` climbs forever unless something calls `Forget`. A key that eventually succeeds and is never forgotten carries its backoff into the next failure. A controller that recovers then still retries as slowly as it did at its worst. `Forget` on success is one line, and its absence is invisible for weeks.

## Write down

- [ ] The predicted-versus-measured table.
- [ ] The two-symptom description of the hot loop.
- [ ] Keep this next to [lab 18](18-forget-to-requeue.md) in the journal: one is too many retries, the other too few.

??? question "Check yourself"
    Twenty different keys all fail at the same moment, then keep failing. Which limiter sets the gaps?

    ??? success "Answer"
        The per-item one at first. Every retry of every key also takes a token from the shared bucket, which holds 100 and refills at 10 per second. Twenty keys spend 100 tokens within about a second, and from then on the bucket's delay can be the longer one. "Max of" picks whichever is longer, retry by retry.

## Clean up

```sh
rm -rf ~/probes/workqueue
```

The topology stays, still untouched.

??? info "Resource notes"
    One short-lived Go process, and one deliberate two-second CPU burn on `forge`.
