<a id="kill-the-leader-read-the-term"></a>
# An election you did not ask for

!!! abstract "At a glance"
    **You will learn:** killing the leader costs one election. The term rises by at least one, writes fail for a short window and then resume, and **no committed write is lost**. That is the safety rule from Figure 2, observed instead of read.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up, and you have done [lab 11](11-find-the-leader-and-move-it.md) and written its Figure 2 answer.

## Why this matters

In [lab 11](11-find-the-leader-and-move-it.md), `move-leader` handed leadership over with no gap. This lab is a failure with a gap, and the contrast between the two is the point. You measure the gap from the client's side and then audit every write the client believed succeeded. The audit leads to the subtle lesson: a write that failed is not the same as a write that didn't happen.

## Setup

Measure the gap before you cause it. In one terminal on `.160`, run a writer that records what it believes it wrote:

```sh
i=0; while true; do
  i=$((i+1))
  if etcdctl put "/elect/$i" "$i" >/dev/null 2>&1; then echo "$i ok"; else echo "$i FAIL"; fi
  sleep 0.1
done | tee /tmp/writes.log
```

In a second terminal, watch the leader column:

```sh
while true; do etcdctl endpoint status --cluster -w table | grep -E 'true|false'; sleep 0.5; done
```

## Steps

### 1. Kill the leader hard

Note the current leader and its term. Then kill it with `SIGKILL`. A graceful stop would hand leadership over the way [lab 11](11-find-the-leader-and-move-it.md) did, because etcd transfers leadership on shutdown.

```sh
ssh zain@10.10.10.16X 'sudo systemctl kill -s SIGKILL etcd'
```

:white_check_mark: **Expect:** the writer prints `FAIL` lines. The killed member drops out of the status table.

### 2. Time the election

Watch the second terminal. Time how long it takes for a new `true` to appear in the `IS LEADER` column, and read the new term.

:white_check_mark: **Expect:** a new leader within a second or two, at a higher term. The writer goes back to `ok`.

### 3. Read the election in a survivor's log

```sh
ssh zain@10.10.10.16Y 'journalctl -u etcd -n 60 --no-pager | grep -iE "elect|term|vote|leader"'
```

Find the line where the member became a candidate, the line where it counted votes, and the line where it became leader. Match them to Figure 2's `RequestVote` rules.

:white_check_mark: **Expect:** a sequence like `became pre-candidate`, `became candidate at term N`, `received MsgVoteResp`, `has received 2 MsgVoteResp votes`, `became leader at term N`.

**Why:** the `pre-candidate` and `MsgPreVote` lines come first because etcd enables Raft's PreVote by default. A member checks that it could win before it raises its term. [Lab 15](15-partition-one-member.md) shows what that protects.

### 4. Bring the dead member back

```sh
ssh zain@10.10.10.16X 'sudo systemctl start etcd'
etcdctl endpoint status --cluster -w table
```

:white_check_mark: **Expect:** the member rejoins as a follower in the **new** term, without an election of its own. Its `RAFT INDEX` catches up with the others.

### 5. Audit the writer

Stop the writer, then check every write it believed succeeded:

```sh
grep ' ok$' /tmp/writes.log | wc -l
etcdctl get --prefix /elect/ --keys-only | grep -c elect
grep FAIL /tmp/writes.log | head
```

:white_check_mark: **Expect:** every `ok` key is present. The second count can be higher than the first, never lower. The `FAIL` errors are `context deadline exceeded`, `etcdserver: no leader`, `etcdserver: leader changed` or `etcdserver: request timed out`.

**Why:** every write the client saw succeed is present. That is the guarantee, and it is the one thing worth being certain of.

### 6. Check the edges of the gap

Look at the *last* `ok` before the first `FAIL`, and the *first* `ok` after the last `FAIL`. Check that both keys are present. Then pick a `FAIL` line and check whether its key exists:

```sh
etcdctl get /elect/<a-FAIL-number>
```

Before you look, decide: is that write absent, present, or unknowable from the client's side alone?

:white_check_mark: **Expect:** both edge keys are present. A `FAIL` key may be present.

**Why:** **a failed write is not a write that didn't happen.** A `put` that timed out may have been committed, with only the response lost. That is why every client that matters, the apiserver included, retries idempotently, and why `resourceVersion` exists as a concurrency token. If you find a `FAIL` key in the store, you have shown at-least-once behaviour on a system known for consistency. Write the difference between *consistent* and *exactly-once* in your own words.

## Takeaway

> Every acknowledged write survives a leader's death. A failed write is not proof that it didn't happen.

The failure window is roughly the election timeout. [Module 2.5](../../phases/02-etcd.md#m2-5) comes back to it, because the election timeout is derived from RTT in the `hardware` doc.

## Write down

- [ ] The term before and after.
- [ ] The write-failure window, in seconds.
- [ ] Your answer to step 6.

??? question "Check yourself"
    Why does the restarted member rejoin without starting an election, even though its term is out of date?

    ??? success "Answer"
        It hears from the new leader first, with a higher term, and becomes its follower. With PreVote it would not raise its own term anyway unless a majority agreed it could win, and they all have a leader.

## Clean up

```sh
etcdctl del --prefix /elect/
rm /tmp/writes.log
etcdctl endpoint health --cluster
```

All three members should report healthy. The topology stays up for the next lab.

??? info "Resource notes"
    A member killed with `SIGKILL` restarts by replaying its WAL. With a small store this is instant. [Lab 9](09-what-a-read-consults-first.md) showed what a large store costs at startup, so run this drill on a *small* store, or budget the wait.
