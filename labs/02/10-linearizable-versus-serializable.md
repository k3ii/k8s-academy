<a id="linearizable-versus-serializable"></a>
# A stale read you caused on purpose

!!! abstract "At a glance"
    **You will learn:** a serializable read is served from one member's local state with **no quorum round trip**, so it can return an older revision than a linearizable read taken at the same moment. From `api_guarantees` you'll name exactly what a client may not infer from a revision number. This closes the question [Phase 1 deferred](../01/06-resourceversion-moves.md).

    **Before you start:** the cluster on [`etcd-only`](../../strands/lab-topologies.md#etcd-only). Read [module 2.1's](../../phases/02-etcd.md#m2-1) `data_model` and `api_guarantees` questions, and [objective 3](../../phases/02-etcd.md#objectives). You'll add a `netem` delay on `.160` and `.161` and remove it again. [Phase 0 taught the tool](../00/12-cut-a-link-then-slow-it.md).

## Why this matters

In Kubernetes, `resourceVersion` *is* an etcd revision. This lab is where that sentence gets its second half: what the number does *not* promise. A stale read isn't an error. It's a correct answer to a weaker question, and nothing in the response tells the two apart. You make one happen on purpose, so you recognise it later.

## Steps

### 1. Show the two modes agree on a healthy cluster

On `.160`. To target one member, override the endpoint list for that command (passing `--endpoints` while `ETCDCTL_ENDPOINTS` is set makes `etcdctl` exit):

```sh
etcdctl put /rv/key v1
ETCDCTL_ENDPOINTS=http://10.10.10.162:2379 etcdctl get /rv/key -w json | grep -o '"revision":[0-9]*'
ETCDCTL_ENDPOINTS=http://10.10.10.162:2379 etcdctl get /rv/key --consistency=s -w json | grep -o '"revision":[0-9]*'
```

:white_check_mark: **Expect:** both reads report the same `revision`.

### 2. Make `.162` hear about writes late

`.162` must be a follower for this to work. Check, and if it is the leader, hand leadership to `m1` (its hex ID is in the `ID` column):

```sh
etcdctl endpoint status -w table          # .162 must show IS LEADER false
etcdctl move-leader <m1's ID>             # only if .162 is the leader
```

Then, on **both `.160` and `.161`**, delay only the traffic they send to `.162`, by 300ms. Check the interface name first with `ip -br link`. The guest may not call it `ens18`.

```sh
sudo tc qdisc add dev ens18 root handle 1: prio
sudo tc qdisc add dev ens18 parent 1:3 handle 30: netem delay 300ms
sudo tc filter add dev ens18 parent 1:0 protocol ip prio 3 u32 match ip dst 10.10.10.162/32 flowid 1:3
```

:white_check_mark: **Expect:** `tc qdisc show dev ens18` on each shows a `prio` root and a `netem` qdisc with `delay 300ms`. From `.160`, `ping -c3 10.10.10.162` shows about 300ms. `ping -c3 10.10.10.161` doesn't.

**Why:** the delay must sit on the path *into* `.162`. Whichever member is leader, its replication messages to `.162` now arrive 300ms late. The other two still form a quorum at full speed, so `.162` applies every write about 300ms after the cluster commits it.

### 3. Drive writes from `.160`

In one terminal:

```sh
while true; do etcdctl put /rv/key "$(date +%s%N)" > /dev/null; done
```

:white_check_mark: **Expect:** the loop runs silently. Writes aren't slowed, because `.162` isn't needed for quorum.

### 4. Read on `.162`, both ways

In another terminal, read `.162` **locally**. Take the serializable read first, then the linearizable one at once:

```sh
ssh zain@10.10.10.162
while true; do
  S=$(etcdctl --endpoints=http://127.0.0.1:2379 get /rv/key --consistency=s -w json | grep -o '"revision":[0-9]*')
  L=$(etcdctl --endpoints=http://127.0.0.1:2379 get /rv/key -w json | grep -o '"revision":[0-9]*')
  echo "S $S   L $L"
done
```

`ETCDCTL_ENDPOINTS` is only set on `.160`, so `--endpoints` is fine here.

:white_check_mark: **Expect:**

- The serializable column is **behind** the linearizable one, by roughly 300ms worth of writes.
- The linearizable read is slower to return, and never behind.

**Why:** a serializable read answers from `.162`'s own applied state, which is 300ms old. A linearizable read first asks the leader for the current commit index (the ReadIndex round trip), then waits until `.162` has applied that far. It pays the delay, and gets a current answer.

### 5. Stop the writes, remove the delay, and check the two converge

Stop the write loop with Ctrl-C. Then, on **both `.160` and `.161`**:

```sh
sudo tc qdisc del dev ens18 root
```

:white_check_mark: **Expect:** within a second, the two columns on `.162` show the same revision. Stop the read loop.

### 6. Write down what the guarantees forbid

Read what [`api_guarantees`](https://etcd.io/docs/v3.6/learning/api_guarantees/) actually promises, and answer three questions:

- Is a revision number comparable **across two different keys**?
- Does the *difference* between two revision numbers mean anything?
- Having read revision `N`, may a client assume a later read returns `≥ N`? Under which consistency mode, and against which member?

:white_check_mark: **Expect:**

- **Ordering, yes.** The revision is one counter for the whole key space, a logical clock. A larger revision means a later change, whichever keys were changed. But it orders *changes*, not keys.
- **Differences, no.** The gap counts every change to *every* key in between. [Lab 8](08-what-sub-is-for.md) showed what doesn't count: a transaction that changes nothing moves the Raft index but not the revision.
- **Monotonic only when linearizable.** Linearizable reads never go backwards. A serializable read, or one served by whichever member your client reconnected to, can.

**Why:** each of these has an exact counterpart in [Phase 1's `resourceVersion` rules](../01/06-resourceversion-moves.md). Match them up one to one. That mapping is why [Phase 1](../../phases/01-operate-shallow.md) deferred the question rather than answering it badly.

## Takeaway

> A stale read is not an error. It's a correct answer to a weaker question, and nothing in the response tells you which question was answered.

The serializable read costs a fraction of the linearizable one in latency, and pays for it with a revision that may lag. On an idle LAN cluster the gap is too small to see, which is exactly why it's dangerous.

## Write down

- [ ] The `resourceVersion = etcd revision` sentence, plus the guarantee it does **not** carry, in one sentence.
- [ ] The three forbidden inferences, each with the `api_guarantees` wording behind it. [The checklist](../../phases/02-etcd.md#checklist) asks for this, and [Phase 3](../../phases/03-api-machinery.md) assumes it.

??? question "Check yourself"
    In step 2 you could have put the `netem` on `.162`'s own interface instead. Why wouldn't that have made its serializable reads stale?

    ??? success "Answer"
        A qdisc on `.162`'s interface delays only what `.162` sends. The leader's replication messages would still arrive on time, so `.162` would stay current. Only its replies, and its linearizable reads' round trip to the leader, would be slow.

## Clean up

```sh
etcdctl del /rv/key
```

Then **check the delay is gone** on both members that had it:

```sh
ssh zain@10.10.10.160 'tc qdisc show dev ens18'
ssh zain@10.10.10.161 'tc qdisc show dev ens18'
```

Neither should list `prio` or `netem`. A forgotten `netem` quietly poisons the leader-election timings in [module 2.2](../../phases/02-etcd.md#m2-2), and costs you a day. **The topology stays.**
