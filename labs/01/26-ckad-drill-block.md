<a id="ckad-drill-block"></a>
# The CKAD drill block, as a timed harness

!!! abstract "At a glance"
    **You will build:** a repeatable timed session. You run it until every task lands inside its clock twice in a row, on a cluster you did not prepare.

    **Before you start:** a **freshly provisioned** [`pair`](../../strands/lab-topologies.md#pair). Not the cluster you spent three weeks on; [the incident note](24-the-incident-note.md) destroyed that on purpose. Use two nodes rather than [`solo`](../../strands/lab-topologies.md#solo), because [the exposure tasks](14-four-ways-to-expose.md) need a NodePort that lands somewhere you are not.

## Why this matters

This is a different activity from every lab before it. Those optimise for referents and fluency. This one optimises for speed and correctness under a clock, so don't blend the two. **Don't read source during this block.** [The phase's framing says why](../../phases/01-operate-shallow.md#ckad-block). A drill against a cluster you built is a drill against your own memory of it, which is why the cluster must be fresh.

## The harness

| | |
|---|---|
| **Clock** | Per task, below. Start it before you read the task, as the exam does. |
| **Docs** | Only what [the tab policy](../../strands/certs.md#tab-policy) permits. Nothing else open. |
| **Environment** | A cluster you did not prepare, with the context set to the wrong namespace. Set it wrong on purpose each session. The first thing that every exam task needs is `-n`. |
| **Pass mark** | Every task inside its clock, **twice in consecutive sessions.** One clean run is luck. |
| **Scoring** | Binary per task. A task that needed a second look did not pass, even if the object is right. |

## Steps

The timed tasks are [the phase's own checklist](../../phases/01-operate-shallow.md#checklist), not a new set.

### 1. Deploy and expose an app — 4 minutes

A Deployment, a Service and a ConfigMap-configured app, exposed through NodePort. From memory, with no docs.

:white_check_mark: **Expect:** this task fails first, and it fails on typing, not recall.

**Why:** `kubectl create deploy --image=... --dry-run=client -o yaml` plus an editor beats hand-written YAML every time. Finding that out under a clock is the point of the clock.

### 2. Diagnose and roll back a wedged rollout — 3 minutes

Work from `kubectl` output alone. Use [the triage order you wrote](22-botch-a-rollout-and-roll-back.md). Run it against all three break-shapes, not only the probe one.

:white_check_mark: **Expect:** this task improves most between sessions.

**Why:** the triage order is a list you own, not a fact you remember.

### 3. Drop and re-add a capability — 3 minutes

A Pod with a dropped-and-re-added capability and `runAsNonRoot`, proven from inside the container, as in [lab 11](11-drop-a-capability-in-a-manifest.md). Don't count on `capsh` in the image; most small images don't ship it. `/proc` is always there:

```sh
kubectl exec $POD -- grep ^Cap /proc/1/status
capsh --decode=<CapBnd hex>        # on the guest, not in the container (Debian: libcap2-bin)
```

:white_check_mark: **Expect:**

- `CapBnd` decodes to the set you asked for, for example only `cap_net_bind_service`.
- `CapEff` is `0000000000000000`.

**Why:** with `runAsNonRoot`, the process runs as a non-zero UID. Kubernetes sets no ambient capabilities, so a non-root process keeps an added capability only in its bounding set, unless the binary carries file capabilities.

### 4. Know what not to drill

What not to drill is as timed as what to drill. [The phase says which topics are wasted effort](../../phases/01-operate-shallow.md#ckad-block). The weights, the mechanics and the practice-resource verdicts are in [the certs strand](../../strands/certs.md#ckad). For the drill list and tactics, see [speed tactics](../../strands/certs.md#speed-tactics) and [practice resources](../../strands/certs.md#practice).

:white_check_mark: **Expect:** your session time goes on the checklist tasks, not on topics the phase rules out.

## Takeaway

> Speed under a clock is its own skill. One clean run is luck; two in a row is a pass.

The exam result is [deliberately not a gate condition](../../phases/01-operate-shallow.md#gate).

## Write down

- [ ] For each session: which tasks passed, and the wall-clock time for each. The trend is the signal, not any single run.

## Clean up

When the block ends, destroy the topology:

```sh
just tofu labs destroy
```

**This ends P1's cluster for good.** [P2](../../phases/02-etcd.md) provisions [`etcd-only`](../../strands/lab-topologies.md#etcd-only), and it needs the RAM.
