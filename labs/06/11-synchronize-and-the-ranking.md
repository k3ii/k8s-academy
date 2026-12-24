<a id="synchronize-and-the-ranking"></a>
# One function decides who dies, and the order is not the one people quote

!!! abstract "At a glance"
    **You will learn:** the memory-eviction victim order is fixed by three comparators applied in sequence, and QoS class is not one of them. "BestEffort goes first" is a consequence you can derive, not a rule the code contains.

    **Before you start:** no topology. Read on [`forge`](../../strands/lab-topologies.md#build-guest) or on any clone of k/k. You need [the prediction table](10-the-signals-before-the-code.md); its answer 3 is scored here.

## Why this matters

The design document from [lab 10](10-the-signals-before-the-code.md) ranks by QoS class. The code doesn't. This is [objective 3](../../phases/06-kubelet-node.md#objectives), and [lab 12](12-an-eviction-you-configured.md) scores your pseudocode against a real eviction.

## Steps

Read in this order, and stop at each boundary.

### 1. Read the threshold types

`pkg/kubelet/eviction/api/types.go`, then `pkg/kubelet/eviction/types.go` (item 11). Answer: how is a percentage threshold represented differently from an absolute one, and what does that force `synchronize()` to do with node capacity?

:white_check_mark: **Expect:** a `ThresholdValue` that holds either a `Quantity` or a `Percentage`. A percentage can only be compared once it is turned into a quantity against the signal's capacity.

### 2. Read `synchronize()` only

`pkg/kubelet/eviction/eviction_manager.go`, `synchronize()` only (item 11). Answer: how many pods does one pass evict, and what happens to the rest?

:white_check_mark: **Expect:** the loop observe → threshold-cross → rank → evict, and **one** pod evicted per pass, then return (`// we kill at most a single pod during each eviction interval`). The next decision waits for the next observation.

**Why:** that is the level-triggered shape from [P4](../../phases/04-controllers.md), in a place people expect a batch algorithm. An eviction cascade is a series of independent decisions, not a plan.

### 3. Read the ranking functions

`synchronize()` picks a rank function from `signalToRankFunc`. The functions themselves, `rankMemoryPressure` and the disk equivalents, live in `pkg/kubelet/eviction/helpers.go`. Answer: where does QoS class enter the comparator sequence, and where does *usage above request* enter it?

:white_check_mark: **Expect:** `rankMemoryPressure` is `orderedBy(exceedMemoryRequests(stats), priority, memory(stats)).Sort(pods)`, a `sort.Sort` over a list of comparators, readable in one screen. None of the three looks at QoS class.

### 4. Write the comparator sequence as pseudocode

In order, with a `file:line` for each step.

:white_check_mark: **Expect:** three steps. (1) Pods whose usage exceeds their memory request go first. (2) Lower priority goes first. (3) Larger usage minus request goes first.

### 5. Hand-rank four pods

Rank these for a `memory.available` eviction, using only your pseudocode:

| Pod | QoS | memory request | current usage | Priority |
|---|---|---|---|---|
| `alpha` | Burstable | 100Mi | 500Mi | 0 |
| `beta` | Burstable | 400Mi | 500Mi | 0 |
| `gamma` | BestEffort | — | 300Mi | 0 |
| `delta` | Burstable | 100Mi | 500Mi | 1000 |

:white_check_mark: **Expect:** `alpha`, `gamma`, `beta`, `delta`.

**Why:** all four exceed their requests, so the first comparator ties. Priority sends `delta` to the back. Usage above request orders the rest: `alpha` 400Mi, `gamma` 300Mi (its request is zero), `beta` 100Mi. The only BestEffort pod ranks **second**, behind a Burstable one. If you put `gamma` first "because it is BestEffort", you used the rule the code doesn't contain.

### 6. Settle where priority sits

Is pod priority compared *before* or *after* usage above request, and does that order depend on a feature gate? Find the answer in the code, not in a blog.

:white_check_mark: **Expect:** after "exceeds request", before "how much above request". No feature gate is checked in the 1.35 ranking.

### 7. Find the shipped defaults

Open `pkg/kubelet/eviction/defaults_linux.go` (item 12) and compare the values with your two guesses from [lab 10](10-the-signals-before-the-code.md). **They are not repeated here**, and [the phase doesn't repeat them either](../../phases/06-kubelet-node.md#m6-3). A default that changes upstream and is stale in your notes is worse than one you can find on demand.

:white_check_mark: **Expect:** at least one default is a percentage and at least one is absolute. That is why `types.go` needed two representations.

## Takeaway

> The ranking is three comparators: over request, priority, amount over request. QoS only shows up because a BestEffort pod's request is zero.

## Write down

- [ ] The comparator pseudocode with citations. [The module's write-down](../../phases/06-kubelet-node.md#m6-3) wants them, so keep the line numbers.
- [ ] Your four-pod ranking, with the deciding comparator named for each pair.
- [ ] The real defaults against your guesses from lab 10.

## Clean up

Nothing to delete. **The topology stays** if it is up; [the next lab](12-an-eviction-you-configured.md) needs the worker.
