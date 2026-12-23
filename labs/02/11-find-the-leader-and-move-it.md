<a id="find-the-leader-and-move-it"></a>
# One leader, three logs, and a handover you asked for

!!! abstract "At a glance"
    **You will learn:** how to name the leader from `endpoint status`, hand leadership to a member you choose without restarting anything, and show that a follower's log index tracks the leader's instead of lagging at random.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up with all three members healthy, and `ETCDCTL_ENDPOINTS` lists all three (from [lab 5](05-three-members-by-hand.md)). If the `netem` delay from [lab 10](10-linearizable-versus-serializable.md) is still on `.162`, remove it first. A 300ms peer delay changes every number below.

## Why this matters

[Module 2.2](../../phases/02-etcd.md#m2-2) starts with Figure 2 of the Raft paper. Before you touch the cluster, answer its reading question: what are the three sub-problems, and which single rule makes a committed entry safe forever? The rest of the module is that rule made operational. This lab shows the parts you can see from outside: one leader, a term, and two indices that move together. [Lab 12](12-kill-the-leader-read-the-term.md) then breaks the leader on purpose.

## Steps

### 1. Find the leader

```sh
etcdctl endpoint status --cluster -w table
```

Five columns matter: the member `ID`, `IS LEADER`, `RAFT TERM`, `RAFT INDEX` and `RAFT APPLIED INDEX`. Before you look it up, say what separates the last two. One is about the log, the other is about the state machine.

:white_check_mark: **Expect:** one row says `true` under `IS LEADER`. All three rows show the same `RAFT TERM`.

**Why:** `RAFT INDEX` is the member's **committed** index, a fact about the Raft log. `RAFT APPLIED INDEX` is how far the server has applied that log to its key-value store. That is the library-versus-server split this module is about.

!!! note "etcd 3.6 shows more columns"
    The 3.6 table also has `STORAGE VERSION`, `DOWNGRADE TARGET VERSION` and `DOWNGRADE ENABLED`. etcd 3.5 doesn't. Ignore them here.

### 2. Watch the indices move together

In one terminal:

```sh
while true; do etcdctl endpoint status --cluster -w table | grep -E 'IS LEADER|http'; echo; sleep 1; done
```

In another, start a write loop:

```sh
while true; do etcdctl put /raft/k "$(date +%s%N)" >/dev/null; done
```

:white_check_mark: **Expect:**

- The three `RAFT INDEX` values stay within a few of each other.
- On every member, the leader included, `RAFT APPLIED INDEX` equals `RAFT INDEX` or trails it by a little.

**Why:** an entry is **committed before it is applied**. The gap between those two numbers is the window in which etcd has durably promised something it hasn't done yet. Leave both loops running.

### 3. Hand leadership to a follower

Take a follower's member ID, in hex, from your [lab 5](05-three-members-by-hand.md) notes or from step 1:

```sh
etcdctl move-leader <follower-hex-id>
```

Watch `RAFT TERM` and `IS LEADER` in the first terminal while it happens.

:white_check_mark: **Expect:** `Leadership transferred from <old> to <new>`, in well under a second. The term goes up by one, and `true` moves to the member you named. No member restarts.

**Why:** the leader sends `MsgTimeoutNow` to the target, which then starts an election at once and wins it. It's a handover, not a failure. `etcdctl` asks each endpoint in `ETCDCTL_ENDPOINTS` for its status and sends the request to the one that is the leader.

### 4. Try the two cases that don't transfer anything

```sh
etcdctl move-leader <the-current-leader's-own-id>
etcdctl --endpoints=http://<a-follower-ip>:2379 move-leader <some-id>    # only a follower in the list
```

:white_check_mark: **Expect:**

- The first command "succeeds" with `Leadership transferred from X to X`. The term doesn't change. Raft ignores a transfer to the node that already leads.
- The second fails with `no leader endpoint given at [http://<a-follower-ip>:2379]`.

**Why:** only the leader can give leadership away. `etcdctl` checks this itself, before it sends anything. If a request did reach a follower, the server would refuse it with `etcdserver: not leader`. The authority to hand over sits with whoever holds it.

### 5. Ask each member who it thinks leads

With the write loop still running:

```sh
for n in 160 161 162; do
  curl -s http://10.10.10.$n:2379/metrics | grep -E '^etcd_server_(has_leader|leader_changes_seen_total|is_leader) '
done
```

:white_check_mark: **Expect:** `has_leader 1` on all three, `is_leader 1` on exactly one, and `leader_changes_seen_total` one higher than before step 3 on each member.

## Takeaway

> An entry is committed before it is applied. The gap between `RAFT INDEX` and `RAFT APPLIED INDEX` is etcd's promise not yet kept.

Everything about watchers in [module 2.3](../../phases/02-etcd.md#m2-3), and about corruption detection in [module 2.5](../../phases/02-etcd.md#m2-5), lives in that gap.

## Write down

- [ ] The three member IDs against their names. Keep them: [the quorum-loss drill](27-lose-quorum.md) needs them when two members are gone and `member list` no longer answers.
- [ ] One sentence that separates `RAFT INDEX` from `RAFT APPLIED INDEX`.

??? question "Check yourself"
    `move-leader` raised the term by one. Why does a voluntary handover need a new term at all?

    ??? success "Answer"
        Leadership belongs to a term. The target becomes leader by winning an election, and every election happens in a new term. `MsgTimeoutNow` only lets it start that election at once, without waiting for its timeout.

## Clean up

Stop both loops, then:

```sh
etcdctl del --prefix /raft/
```

The topology stays up for the next lab.
