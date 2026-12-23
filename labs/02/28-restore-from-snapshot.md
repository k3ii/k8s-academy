<a id="restore-from-snapshot"></a>
# 2.C3 — put the cluster back, and count what you lost

!!! abstract "At a glance"
    **You will learn:** a snapshot restore rebuilds a cluster in a fixed order that you cannot vary. It returns the store to **exactly** the revision the snapshot was taken at, so everything written since is gone, silently, with no error anywhere. The procedure is the skill. Counting what disappeared is the lesson.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up with three healthy members. You need the stale `~/before-quorum-loss.db` you kept from [lab 27](27-lose-quorum.md), and [lab 24's](24-the-on-disk-trio.md) `new` versus `existing` sentence. This is [drill 2.C3](../../phases/02-etcd.md#chaos), [manual drill 1](../../strands/chaos.md#manual-drills), and the second half of [capstone artifact 1](../../phases/02-etcd.md#capstone).

## Why this matters

A restore is a rollback of the whole keyspace to a point in time. On a Kubernetes cluster, every object created since the snapshot (pods, secrets, RBAC bindings) is gone, while the workloads made from them may still run on nodes that have not heard. That gap between the store and the world is what makes etcd restores harder than database restores.

**This is not CKA preparation.** *Implement etcd backup and restore* was [removed from the CKA curriculum in v1.32](../../strands/certs.md#cka-changes). The strand calls it the biggest trap in that revision, because it is the most-drilled task in every older question bank. The drill stays here at full length because it is a real operational skill and [the capstone](../../phases/02-etcd.md#capstone) is built on it.

## Setup

### 1. Make something to lose

`snapshot save` talks to exactly one endpoint, so name it:

```sh
etcdctl --endpoints=http://10.10.10.160:2379 snapshot save /tmp/snap-A.db
etcdctl endpoint status -w json | python3 -c 'import sys,json; print("revision at snapshot:", json.load(sys.stdin)[0]["Status"]["header"]["revision"])'

for i in $(seq 1 300); do etcdctl put /after/k$i "written-after-the-snapshot" > /dev/null; done
etcdctl get --prefix /after/ --keys-only | grep -c after
```

:white_check_mark: **Expect:** `Snapshot saved at /tmp/snap-A.db`, the revision, then `300`.

Three hundred keys now exist that the snapshot has never heard of. Write that number down. You will check it again in twenty minutes.

## Steps

### 1. Inspect the snapshot before you trust it

A snapshot file is a bbolt database. You can read it without restoring anything:

```sh
etcdutl snapshot status /tmp/snap-A.db -w table
~/etcd-dump-db list-bucket /tmp/snap-A.db
```

:white_check_mark: **Expect:** a table with `HASH`, `REVISION`, `TOTAL KEYS` and `TOTAL SIZE`, and a list of buckets including `key`, `meta` and `members`. The revision matches the one you printed in setup.

**Why:** checking a backup is not the same as having one. This command is the difference.

### 2. Find out which binary owns the restore

```sh
etcdutl snapshot restore --help | head -20
etcdctl snapshot restore --help 2>&1 | head -5
```

:white_check_mark: **Expect:** `etcdutl` prints the restore flags. On 3.6, `etcdctl` has no `restore`: its `snapshot` command only has `save`, so you get the `snapshot` help instead. (On 3.5, `etcdctl snapshot restore` still works, with a deprecation warning.)

**Why:** offline operations moved from `etcdctl` to `etcdutl`. Which of the two your release accepts is a fact about the version from [lab 5](05-three-members-by-hand.md), and [checking it rather than citing it](../../strands/source-archaeology.md#drills) is the phase's standing habit.

### 3. Stop all three members

All of them, before you restore any of them:

```sh
for n in 160 161 162; do ssh zain@10.10.10.$n 'sudo systemctl stop etcd'; done
```

:white_check_mark: **Expect:** `systemctl is-active etcd` prints `inactive` on all three.

### 4. Restore once per member

Each member gets its own name, all from the same file, all with the **same new token**:

```sh
cp /tmp/snap-A.db ~/
scp /tmp/snap-A.db zain@10.10.10.161:~ ; scp /tmp/snap-A.db zain@10.10.10.162:~

# on .160
sudo rm -rf /var/lib/etcd/*
sudo etcdutl snapshot restore ~/snap-A.db \
  --name m1 \
  --initial-cluster m1=http://10.10.10.160:2380,m2=http://10.10.10.161:2380,m3=http://10.10.10.162:2380 \
  --initial-cluster-token academy-restored-1 \
  --initial-advertise-peer-urls http://10.10.10.160:2380 \
  --data-dir /var/lib/etcd
```

Repeat on `.161` and `.162`, changing only `--name` and `--initial-advertise-peer-urls`.

:white_check_mark: **Expect:** on each member, log lines ending in `restored snapshot`, and a fresh `member/` directory under `/var/lib/etcd`.

:warning: **If** restore fails with `data-dir "/var/lib/etcd" not empty`, the `rm` was skipped.

### 5. Fix the unit files

Change `--initial-cluster-token` to the token you restored with, on all three:

```
  --initial-cluster-token academy-restored-1 \
```

:white_check_mark: **Expect:** all three units carry `academy-restored-1` and `--initial-cluster-state new`.

**Why:** with a WAL on disk, etcd ignores the `--initial-cluster-*` flags, so this edit does not change the next start. It keeps the unit honest about the cluster that now exists. The next person who wipes a data dir and starts the member will rely on it.

On a kubeadm cluster this step is editing `/etc/kubernetes/manifests/etcd.yaml` instead, which is [the static pod you moved in P1](../01/04-static-pod-blip.md). Same step, different file.

### 6. Start all three and verify

```sh
for n in 160 161 162; do ssh zain@10.10.10.$n 'sudo systemctl daemon-reload && sudo systemctl start etcd'; done
etcdctl member list -w table
etcdctl endpoint status --cluster -w table
etcdctl endpoint hashkv --cluster -w table
```

:white_check_mark: **Expect:** three started members with new IDs, one leader, and three matching hashes.

### 7. Count

This is the moment the drill exists for:

```sh
etcdctl get --prefix /after/ --keys-only | grep -c after
etcdctl endpoint status -w json | python3 -c 'import sys,json; print("revision now:", json.load(sys.stdin)[0]["Status"]["header"]["revision"])'
```

:white_check_mark: **Expect:** `0` keys under `/after/`, and the revision is the snapshot's, not the one you had before the restore.

**Why:** three hundred writes that returned success to a client are gone. There is no error, no alarm, and no log line naming them. That is why this step is a count and not a `kubectl get`.

### 8. Do it wrong, on purpose

Run the procedure three more times, each with one mistake, and note what each one produces:

- restore with the **old** token (`academy-1`);
- restore only one member, then start all three;
- skip step 3, and restore under a running member.

:white_check_mark: **Expect:** each one fails in its own way, and each failure is one somebody has shipped. Watch the first one closely: it can come up looking healthy.

**Why:** the new `--initial-cluster-token` is what keeps the restored cluster apart from the old one. With the old token and the same names and URLs, the member IDs and the cluster ID are the same as the old cluster's. A stale member from the old cluster, with its old data, would be accepted back and could hand over a log it has no right to.

## Takeaway

> A restore rolls the whole keyspace back to the snapshot's revision, and nothing tells you what was lost.

## Write down

- [ ] The procedure as five ordered steps, each with one clause on *why here*. Write it so another person could follow it without this page. It is [the checklist's](../../phases/02-etcd.md#checklist) restore item.
- [ ] The count from step 7.
- [ ] The three failures from step 8.

## Clean up

```sh
rm /tmp/snap-A.db ~/before-quorum-loss.db ~/snap-A.db ~/before-quorum-loss.db
for n in 161 162; do ssh zain@10.10.10.$n 'rm -f ~/snap-A.db'; done
etcdctl endpoint hashkv --cluster -w table
```

Confirm three healthy members, agreeing hashes, and `--initial-cluster-state new` in each unit. The topology stays up: [the capstone](29-the-capstone-writeup.md) runs the whole sequence once more, in one sitting, and is the last thing the cluster does.

??? info "Resource notes"
    The restore writes a fresh data dir per member from a snapshot the size of the store. On a small store it is instant. **The time it takes grows with the store, and stating it is part of a recovery plan.** Time yours, and note the store size next to it.
