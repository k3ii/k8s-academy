<a id="three-queues-and-two-exits"></a>
# The queue state machine, written from the doc before any code is opened

!!! abstract "At a glance"
    **You will build:** a one-page state machine of the scheduling queue. It shows every queue a pod can be in, every transition, what causes each one, and **the two different ways a pod leaves the unschedulable set**, with the timing of each.

    **Before you start:** no topology; reading only. You need [the located queue](18-find-the-queue-yourself.md) to check your drawing against afterwards. Draw from `sig-scheduling/scheduler_queues.md` first: [the area says to read it before the source](../../strands/source-reading.md#area-3-scheduler). At 7.2 KB it is a fraction of the code's size and carries the whole model.

## Why this matters

[Module 5.4](../../phases/05-scheduler.md#m5-4) is where mental models of the scheduler break. The usual mistake is to treat the two exits from `unschedulablePods` as one. This drawing is what the next three labs score: [lab 20](20-watch-a-pod-move.md) times the exits, [lab 21](21-the-backoff-you-can-time.md) times the backoff, and [lab 23](23-the-hint-that-decides-a-retry.md) shows what decides an event-driven exit.

## Steps

### 1. Read the doc and draw the machine

Read the doc end to end. Draw the machine. Don't open a `.go` file yet.

:white_check_mark: **Expect:** a drawing with three holding places (`activeQ`, `backoffQ`, `unschedulablePods`) and arrows between them, each labelled with its cause.

### 2. Mark the two exits from the unschedulable set

Mark them on your drawing in a different colour. One is *event-driven* and one is *time-driven*.

:white_check_mark: **Expect:** two arrows out of `unschedulablePods`: a cluster event, and a periodic flush of pods that have waited too long.

**Why:** conflating these two is the mistake this module exists to prevent.

### 3. Check the drawing against the source

Open the files [you inventoried](18-find-the-queue-yourself.md) and check the drawing against them:

```sh
grep -n 'func .*flushUnschedulable\|func .*movePodsToActiveOrBackoffQueue\|func .*flushBackoffQCompleted' pkg/scheduler/backend/queue/*.go
```

:white_check_mark: **Expect:** all three functions in `scheduling_queue.go`, and more transitions than you drew. One that the doc may not show: in 1.35, when `activeQ` is empty the scheduler pops a pod from `backoffQ` before its backoff ends. That's the `SchedulerPopFromBackoffQ` feature (KEP-5142), beta and on by default since 1.33.

### 4. Find the durations

All of them are constants or options with defaults. Get the numbers, not the names:

```sh
grep -rn 'DefaultPodInitialBackoffDuration\|DefaultPodMaxBackoffDuration\|podMaxInUnschedulablePodsDuration\|flushUnschedulable' pkg/scheduler/ | grep -v _test.go
```

:white_check_mark: **Expect:**

- Initial backoff `1 * time.Second` and maximum backoff `10 * time.Second`, in `scheduling_queue.go`.
- `DefaultPodMaxInUnschedulablePodsDuration` of `5 * time.Minute`.
- In `Run`, `flushUnschedulablePodsLeftover` every `30*time.Second`, and `flushBackoffQCompleted` once per one-second window.

**Why:** a pod leaves on the timer between 5 minutes and 5 minutes 30 seconds after its last attempt. An event moves it in milliseconds.

### 5. Say why there is a backoff queue at all

Answer the module's question in one paragraph: **why is there a backoff queue, given that there is already an unschedulable set?** The two hold pods for different reasons, and a pod can pass through both. Say what each one protects against, and which one protects the *API server* rather than the scheduler.

:white_check_mark: **Expect:** an answer about a pod that fails *repeatedly and quickly*. That's the same hot-loop shape [P4 measured on a workqueue](../../phases/04-controllers.md#m4-2), here protecting the API server and the scheduler's throughput from one pathological pod.

### 6. Write three predictions

Predict, in writing, three things you'll check on a live cluster:

- how long after freeing resources an unschedulable pod is scheduled;
- how long a pod that has failed repeatedly waits between attempts, at attempt 1, 3 and 6;
- whether a pod that has been unschedulable for a long time is retried even if nothing in the cluster changed, and after how long.

:white_check_mark: **Expect:** three dated predictions. [Lab 20](20-watch-a-pod-move.md) scores the first and third, and [lab 21](21-the-backoff-you-can-time.md) scores the second.

## Takeaway

> The periodic flush is a safety net for missed events, not the mechanism.

The time-driven exit takes minutes and the event-driven one takes milliseconds. That gap of three or four orders of magnitude is the most important number in the module. A cluster where pods routinely take minutes to schedule after resources free up has a broken event path, and the net is catching everything.

## Write down

- [ ] The state machine, and the durations with `file:line`.
- [ ] The paragraph from step 5.
- [ ] The three predictions, dated, to be scored in the next two labs.

## Clean up

Nothing created. The topology stays.

??? info "Resource notes"
    Reading only. No change to the 7.5GB.
