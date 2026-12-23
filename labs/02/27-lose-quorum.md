<a id="lose-quorum"></a>
# 2.C2 — stop two of three and meet a cluster that cannot decide anything

!!! abstract "At a glance"
    **You will learn:** with two of three members stopped, the survivor serves stale serializable reads and **nothing else**: no writes, no linearizable reads, no member changes, no leader. Recovery is not a restart. It is a decision to abandon the old cluster's membership, and `--force-new-cluster` is the flag that makes it.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up, with three healthy members and agreeing hashes after [lab 26](26-corrupt-a-member.md). You need shell access to the Proxmox host for `qm`. This is [drill 2.C2](../../phases/02-etcd.md#chaos), [manual drill 3](../../strands/chaos.md#manual-drills), and half of [capstone artifact 1](../../phases/02-etcd.md#capstone).

    **Keep it running:** keep `~/before-quorum-loss.db`. [Lab 28](28-restore-from-snapshot.md) wants a snapshot that is deliberately stale.

## Why this matters

[Lab 15](15-partition-one-member.md) took one member away. This takes two, and the difference is not one of degree. With one member lost, the cluster is fine and one member is stranded. With two lost, there is no cluster. The fix is an operator stepping outside the protocol, so you need to know exactly what it costs.

## Setup

### 1. Take a snapshot first

You are about to do something that might end with a cluster you cannot recover, and [lab 28](28-restore-from-snapshot.md) is the other half of this one. `snapshot save` talks to exactly one endpoint, so name it:

```sh
etcdctl put /quorum/before yes
etcdctl --endpoints=http://10.10.10.160:2379 snapshot save ~/before-quorum-loss.db
scp ~/before-quorum-loss.db zain@10.10.10.160:~   # keep a copy off the member you will keep
etcdctl member list -w table                          # you will need these IDs when member list stops working
```

:white_check_mark: **Expect:** `Snapshot saved at /home/…/before-quorum-loss.db`, and three members in the table. Copy the IDs somewhere. The snapshot goes in your home directory, not `/tmp`: Debian 13's `/tmp` is a tmpfs and a reboot before lab 28 would erase it.

:warning: **If** `snapshot save` fails with `snapshot must be requested to one selected node, not multiple`, you left out `--endpoints`. `ETCDCTL_ENDPOINTS` lists all three members.

## Steps

### 1. Stop two members

**Stop the guests, not the process.** [The chaos strand says why](../../strands/chaos.md#cannot-express): a killed process is a lesson about supervision, and this drill is about a machine being gone. On the Proxmox host:

```sh
qm stop <vmid-of-.161>
qm stop <vmid-of-.162>
```

:white_check_mark: **Expect:** both VMs show `stopped` in `qm list`.

### 2. Try everything from `.160`

Predict each result first:

```sh
etcdctl --endpoints=http://127.0.0.1:2379 put /quorum/after no
etcdctl --endpoints=http://127.0.0.1:2379 get /quorum/before
etcdctl --endpoints=http://127.0.0.1:2379 get /quorum/before --consistency=s
etcdctl --endpoints=http://127.0.0.1:2379 member list
etcdctl --endpoints=http://127.0.0.1:2379 member remove <id-of-.161>
etcdctl --endpoints=http://127.0.0.1:2379 endpoint status -w table
```

:white_check_mark: **Expect:**

- `put`, the linearizable `get`, `member list` and `member remove` all fail with a timeout or a no-leader error.
- The serializable `get` works, and returns `yes` from before the loss.
- `endpoint status` answers, because it is local. It shows no leader, and `etcdserver: no leader` in the `ERRORS` column.

**Why:** `member list` is linearizable by default (`--consistency l`), so it needs a leader too.

### 3. Explain why `member remove` is refused

It is the operation that would *fix* things: with one member, one member is a quorum. Say why it is refused, and why a system that allowed it would be unsafe.

:white_check_mark: **Expect:** a membership change is a Raft log entry like any other, so it needs a quorum of the membership it is changing. A cluster cannot vote itself smaller when it cannot vote at all. It is the same safety rule as [lab 15](15-partition-one-member.md), one level up.

### 4. Read what the survivor says

```sh
ssh zain@10.10.10.160 'journalctl -u etcd -n 40 --no-pager'
```

:white_check_mark: **Expect:** repeated failed connections to the two peers, and repeated pre-vote campaigns that `.160` starts and cannot win.

**Why:** `--pre-vote` is on by default, so a member that cannot win a pre-vote does not raise its term. When the others come back, it does not force a needless election.

### 5. Recover with `--force-new-cluster`

Stop the survivor, and check the flag your binary takes:

```sh
ssh zain@10.10.10.160 'sudo systemctl stop etcd'
ssh zain@10.10.10.160 'sudo etcdutl snapshot restore --help; sudo etcd --help 2>&1 | grep -i force-new-cluster'
```

Add `--force-new-cluster` to `.160`'s unit, start it, and read what it did:

```sh
ssh zain@10.10.10.160 'sudo systemctl daemon-reload && sudo systemctl start etcd'
etcdctl --endpoints=http://10.10.10.160:2379 member list -w table
etcdctl --endpoints=http://10.10.10.160:2379 put /quorum/after yes
```

:white_check_mark: **Expect:** `member list` shows **one** member, `.160`, and the `put` prints `OK`.

**Why:** `--force-new-cluster` rewrites the survivor's membership so that it alone is the cluster. It drops any uncommitted entries in its own WAL, and it never had what the other two knew and it did not. That is the trade, and you must say it out loud: this is not a repair. It is a statement that whatever is lost is acceptably lost. On a Kubernetes cluster, that is objects created in the last few seconds.

### 6. Take the flag back out at once

Remove `--force-new-cluster` from `.160`'s unit, then:

```sh
ssh zain@10.10.10.160 'sudo systemctl daemon-reload && sudo systemctl restart etcd'
etcdctl --endpoints=http://10.10.10.160:2379 endpoint health
```

:white_check_mark: **Expect:** `.160` healthy, still a one-member cluster.

**Why:** a member that keeps `--force-new-cluster` in its unit throws away the cluster's membership every time it restarts. It is a trap that waits until a reboot months later.

### 7. Rebuild to three

Start one of the stopped guests:

```sh
qm start <vmid-of-.161>
ssh zain@10.10.10.161 'journalctl -u etcd -n 30 --no-pager'
```

:white_check_mark: **Expect:** `.161` comes back believing in the *old* cluster. It has the old membership on disk, and that cluster no longer exists, so `.160` turns it away.

Fix it the way [lab 24](24-the-on-disk-trio.md) did: `member add` on the survivor, wipe the data dir, set `--initial-cluster-state existing` and the `--initial-cluster` that `member add` printed, then start it. Repeat for `.162`. Do one member at a time, and check health between them.

:white_check_mark: **Expect:** `etcdctl endpoint status --cluster -w table` shows three members and one leader.

## Takeaway

> `--force-new-cluster` is not a repair. It is an operator stepping outside the protocol and taking responsibility for what is lost.

## Write down

- [ ] The six outcomes from step 2.
- [ ] Your answer to step 3.
- [ ] What `--force-new-cluster` costs.
- [ ] The recovery in order, written so someone else could follow it. That procedure plus [the restore](28-restore-from-snapshot.md) is [capstone artifact 1](../../phases/02-etcd.md#capstone).

## Clean up

```sh
ssh zain@10.10.10.160 'grep -c force-new-cluster /etc/systemd/system/etcd.service'   # must be 0
etcdctl endpoint hashkv --cluster -w table
etcdctl del --prefix /quorum/
```

Confirm three healthy members with agreeing hashes. **Keep `~/before-quorum-loss.db`.** [The restore drill](28-restore-from-snapshot.md) wants a snapshot that is deliberately stale. The topology stays up.

??? info "Resource notes"
    `qm stop` frees 2.0 GB while the guests are off. That is no help: the phase's whole [3.0 GB](../../strands/lab-topologies.md#etcd-only) was never the limit. What it buys is honesty. [No chaos tool can express this](../../strands/chaos.md#cannot-express), so the fault is a machine that is off.
