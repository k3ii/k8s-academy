<a id="the-on-disk-trio"></a>
# Three kinds of file, and which one you cannot lose

!!! abstract "At a glance"
    **You will learn:** a member keeps three kinds of file: WAL segments, Raft snapshot files (`.snap`) and the bbolt `db`. Only the WAL has no other source. You will predict what happens when each goes missing, then delete them in turn on one member and check your prediction. You will also learn the procedure that makes all of this survivable: remove the member and add it back.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up with three healthy members and a small store after [lab 23's](23-fill-the-quota.md) clean-up. Answer [module 2.5's](../../phases/02-etcd.md#m2-5) `persistent-storage-files` question first: what is each file *for*, and which can be rebuilt from the others? **Predict every outcome before step 3.**

## Why this matters

A member that fails to start is not the surprise here. Being wrong about *which* deletion stops it is the finding. All the damage happens on `.162`, and `.160` and `.161` carry the cluster throughout. This is the first lab in the phase that relies on that, and every lab after it does too. [The restore drill](28-restore-from-snapshot.md) depends on the `new` versus `existing` sentence you write here.

## Steps

### 1. Look at what is there

```sh
ssh zain@10.10.10.162 'find /var/lib/etcd -type f -printf "%10s  %p\n" | sort -k2'
```

Note which directory holds which file, how many WAL segments there are, and **whether any `.snap` files exist at all**.

:white_check_mark: **Expect:**

- `member/snap/db`, the bbolt file.
- `member/wal/*.wal`, each exactly `64000000` bytes.
- Possibly `member/snap/*.snap` files.

**Why:** WAL segments are pre-allocated to a fixed 64 MB, so a segment's size tells you nothing about how much is in it. A `.snap` file is written every `--snapshot-count` applied entries (10,000 by default in 3.6; it was 100,000 in 3.5). Whether you have one decides step 3.

### 2. Take a safety copy, then stop the member

```sh
ssh zain@10.10.10.162 'sudo systemctl stop etcd && sudo cp -a /var/lib/etcd /var/lib/etcd.bak'
```

:white_check_mark: **Expect:** no output. The copy lets you repeat the lab.

### 3. Delete the `db` and start it

Predict first: does it come back, and if so, from what?

```sh
ssh zain@10.10.10.162 'sudo rm -f /var/lib/etcd/member/snap/db && sudo systemctl start etcd'
ssh zain@10.10.10.162 'journalctl -u etcd -n 40 --no-pager'
etcdctl endpoint status --cluster -w table
```

:white_check_mark: **Expect:** it depends on step 1.

- **No `.snap` files:** the member comes back. It creates an empty `db` and replays the whole WAL into it.
- **A `.snap` file exists:** the member panics with `failed to recover v3 backend from snapshot` and `failed to find database snapshot file`. It does not come back.

**Why:** the `db` is derived state, the log applied. But once a `.snap` exists, a restart starts from that snapshot plus the WAL after it. The `db` is expected to hold everything up to the snapshot, and the WAL no longer replays those entries. So a missing `db` is only rebuildable while no snapshot has been taken.

### 4. Restore the copy, then delete the WAL

Predict first:

```sh
ssh zain@10.10.10.162 'sudo systemctl stop etcd && sudo rm -rf /var/lib/etcd && sudo cp -a /var/lib/etcd.bak /var/lib/etcd'
ssh zain@10.10.10.162 'sudo rm -rf /var/lib/etcd/member/wal && sudo systemctl start etcd'
ssh zain@10.10.10.162 'journalctl -u etcd -n 40 --no-pager'
```

:white_check_mark: **Expect:** the member does not start. The log says `member <id> has already been bootstrapped`.

**Why:** with no WAL, the member thinks it is new. `--initial-cluster-state new` tells it to bootstrap a cluster, so it asks its peers, finds its own ID already in their member list, and refuses. The WAL is the record of what was agreed, and nothing else holds it.

### 5. Remove the member and add it back

Whatever happened in steps 3 and 4, the fix is the same. Removing and re-adding is not the same as restarting:

```sh
etcdctl member list -w table
etcdctl member remove <the-.162-member-id>
etcdctl member add m3 --peer-urls=http://10.10.10.162:2380
```

Read what `member add` prints. It gives you an `--initial-cluster` and an `--initial-cluster-state`. The state is **not** what [lab 5's](05-three-members-by-hand.md) unit file says. Change `.162`'s unit to `--initial-cluster-state existing`, then stop the member (it may be in a restart loop), wipe its data dir, and start it:

```sh
ssh zain@10.10.10.162 'sudo systemctl stop etcd; sudo rm -rf /var/lib/etcd/* && sudo systemctl daemon-reload && sudo systemctl start etcd'
etcdctl endpoint status --cluster -w table
```

:white_check_mark: **Expect:**

- `member add` prints `ETCD_INITIAL_CLUSTER_STATE="existing"`.
- Three members in `endpoint status`, `.162` with a new member ID, and the same `RAFT TERM` on all three.

**Why:** a member that cannot be repaired is removed and re-added, not fixed. Its data is in the other two.

### 6. Say why the two states exist

`new` versus `existing` is one word in one flag. It decides whether the member tries to *bootstrap a cluster* or *join one*. Name what goes wrong if a member that should join bootstraps instead.

:white_check_mark: **Expect:** a member that bootstraps when it should join builds its member list and cluster ID from `--initial-cluster`, instead of taking the real cluster's. At best its peers reject it, as in step 4. At worst, if the members it bootstraps with are also new, you get a second cluster with its own history under the same names and URLs. This is the failure [the restore drill](28-restore-from-snapshot.md) is built to avoid, and why a restore uses a fresh `--initial-cluster-token`.

## Takeaway

> The WAL is the only file with no other source. The `db` is the log applied, and `.snap` files let the WAL be cut short. A member that cannot be repaired is removed and re-added.

## Write down

- [ ] The three files, what each is for in one clause, and which one cannot be rebuilt.
- [ ] Which regime your member was in (`.snap` or not), and what step 3 did as a result.
- [ ] The `new` versus `existing` sentence from step 6. [The restore drill](28-restore-from-snapshot.md) assumes it.

??? question "Check yourself"
    Your member has run for months and has `.snap` files. Someone deletes its `db` by mistake. What do you do?

    ??? success "Answer"
        Don't try to rebuild the `db` from the WAL on that member. Remove the member, wipe its data dir, add it back with `--initial-cluster-state existing`, and let the leader send it a full snapshot.

## Clean up

```sh
ssh zain@10.10.10.162 'sudo rm -rf /var/lib/etcd.bak'
```

**Put `.162`'s unit back to `--initial-cluster-state new`**, so it matches the other two and a future restart does not carry a flag that was true for one afternoon. Confirm three healthy members:

```sh
etcdctl endpoint health --cluster
```

The topology stays up.

??? info "Resource notes"
    `cp -a /var/lib/etcd` doubles that member's data directory on a 10G guest. With the store small after [lab 23's](23-fill-the-quota.md) clean-up this is nothing. If you skipped that clean-up, do it now, before step 2.
