<a id="partition-one-member"></a>
# 2.C5 — cut one member off the peer port

!!! abstract "At a glance"
    **You will learn:** a member cut off from its peers can't serve writes *or* linearizable reads, while the majority carries on serving both. The isolated member reports a leaderless cluster, not a network error. This is Figure 2's safety rule made operational, and it is the drill [module 2.2](../../phases/02-etcd.md#m2-2) points at.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up with three healthy members, and you have done [lab 12](12-kill-the-leader-read-the-term.md). Make sure the leader is **not** `.162`. If it is, move it away with `etcdctl move-leader` ([lab 11](11-find-the-leader-and-move-it.md)), so that the first run isolates a follower.

## Why this matters

In [lab 12](12-kill-the-leader-read-the-term.md) a member died. Here nothing dies. The isolated member is healthy, its disk is fine, and its client port answers. It is simply outvoted, and it's the *only* one that thinks anything is wrong. That makes it the failure whose broken segment nobody suspects: anyone debugging from client errors looks at the client-to-etcd network, which is the one part that works.

## Setup

Watch from the majority side, on `.160`:

```sh
while true; do etcdctl --endpoints=http://10.10.10.160:2379,http://10.10.10.161:2379 \
  endpoint status -w table; sleep 1; done
```

## Steps

### 1. Drop peer traffic on `.162`

Drop the peer port in both directions. Leave the client port alone:

```sh
ssh zain@10.10.10.162
sudo iptables -A INPUT  -p tcp --dport 2380 -j DROP
sudo iptables -A OUTPUT -p tcp --dport 2380 -j DROP
```

Use `DROP`, not `REJECT`. A rejection is a fast, explicit failure, and it produces a different and much less interesting set of log lines than silence does. [P0 made this distinction](../00/12-cut-a-link-then-slow-it.md); this is where it pays off.

:white_check_mark: **Expect:** both commands return silently. `sudo iptables -S | grep 2380` lists the two rules.

:warning: **If `iptables: command not found`**, the guest doesn't have it yet. Install it with `sudo apt-get install -y iptables`. On Debian 13 that is the `iptables-nft` front end, which writes nftables rules, so the commands above work unchanged.

### 2. Try three requests on the isolated member

From `.162`, over the untouched client port:

```sh
etcdctl --endpoints=http://127.0.0.1:2379 put /part/k v
etcdctl --endpoints=http://127.0.0.1:2379 get /part/k
etcdctl --endpoints=http://127.0.0.1:2379 get /part/k --consistency=s
```

:white_check_mark: **Expect:**

- The `put` hangs for about 5 seconds, then fails with `context deadline exceeded`. That is `etcdctl`'s own `--command-timeout`. The member has no leader to forward the proposal to, so it holds it until the deadline.
- The linearizable `get` fails the same way, after the same wait.
- The serializable `get` succeeds at once, with no error.

What the errors are **not** matters most: no connection refused, no DNS failure, no TLS error. The client's socket to `.162` is fine. The member is answering, and its answer is *"I can't safely serve this."*

**Why:** the serializable read answers from the member's local copy, which gets staler every second. **A serializable read from a partitioned member returns confidently wrong data, with no error, for as long as the partition lasts.** That is the cost of the mode [lab 10](10-linearizable-versus-serializable.md) had you measure, and it's why the apiserver's default is the expensive one.

### 3. Confirm the majority doesn't care

From `.160`:

```sh
etcdctl --endpoints=http://10.10.10.160:2379 put /part/majority v
etcdctl --endpoints=http://10.10.10.160:2379 get /part/majority
```

:white_check_mark: **Expect:** both succeed instantly.

### 4. Read what the isolated member says about itself

```sh
ssh zain@10.10.10.162 'journalctl -u etcd -n 40 --no-pager'
ssh zain@10.10.10.162 'curl -s http://127.0.0.1:2379/metrics | grep -E "^etcd_server_(has_leader|leader_changes_seen_total) "'
```

:white_check_mark: **Expect:** the log shows `lost leader` and repeated `became pre-candidate` lines, with peer connection errors in between. `etcd_server_has_leader` is `0`.

### 5. Check the term on both sides

Note the isolated member's term (from `-w table` on `127.0.0.1`), and the majority's term (from the setup loop). Then answer: did the isolated member's term climb while it was cut off?

If it did, say what happens when it rejoins carrying a higher term. If it did **not**, find the mechanism that stopped it: search the raft clone for `PreVote` and read what it does. Say which problem it exists to solve.

:white_check_mark: **Expect:** the term did **not** climb. The isolated member stays a pre-candidate, at the same term as before the cut.

**Why:** etcd enables PreVote by default. A pre-candidate asks whether it *could* win before it raises its term, and nobody answers, so it never does. Without PreVote, its term would climb on every timeout. On rejoining, that higher term would force the healthy leader to step down and cause a needless election.

### 6. Heal it, and time the recovery

```sh
ssh zain@10.10.10.162 'sudo iptables -D INPUT -p tcp --dport 2380 -j DROP; sudo iptables -D OUTPUT -p tcp --dport 2380 -j DROP'
etcdctl endpoint status --cluster -w table
```

:white_check_mark: **Expect:** within a second or two, `.162` is a follower again, at the majority's term, with `RAFT INDEX` caught up. No election happens.

### 7. Isolate the leader instead

Run steps 1 to 6 again, with one change: isolate the member that **is** the leader. Before you start, predict whether the majority elects a new leader, how long it takes, and what the old leader does with the writes it accepted in the meantime.

:white_check_mark: **Expect:**

- The majority elects a new leader within roughly the election timeout, at a higher term.
- The old leader steps down by itself, after about one election timeout. Its log says `stepped down to follower since quorum is not active`.
- The writes it accepted after the cut were never committed. Their clients got errors, and on healing, the new leader's log overwrites those entries.
- Until you heal it, the old leader serves stale serializable reads, like `.162` in step 2.

**Why:** etcd runs Raft with CheckQuorum on. A leader that hasn't heard from a quorum for an election timeout steps down, without waiting to see the higher term.

## Takeaway

> A minority member can't serve writes because it can't prove it still holds the latest committed state. That is a claim about safety, not about connectivity.

## Write down

- [ ] The three outcomes from step 2, one line each.
- [ ] Your answer to step 5.
- [ ] *Why a minority member can't serve writes.* It is on [the checklist](../../phases/02-etcd.md#checklist), and it must be a claim about safety. "It can't reach a quorum" is a description, not a reason.

??? question "Check yourself"
    A client connected only to `.162` during the partition sees every write fail but every serializable read succeed. What should it conclude about the network?

    ??? success "Answer"
        Nothing about its own network path, which is working. The member is answering. The fault is between the member and its peers, which the client can't see. Only a linearizable read, or the `has_leader` metric, reveals it.

## Clean up

On `.162`:

```sh
sudo iptables -S | grep 2380      # must print nothing
```

Then delete the keys:

```sh
etcdctl del --prefix /part/
```

The topology stays up for the next lab.

??? info "Resource notes"
    No cost: two rules, and a `-D` for each. It's the cheapest drill in the phase, and it does more work than most of them.
