<a id="three-members-by-hand"></a>
# Three members, wired together by hand

!!! abstract "At a glance"
    **You will build:** a healthy three-member etcd cluster on [`etcd-only`](../../strands/lab-topologies.md#etcd-only), started from unit files you wrote. `etcdctl endpoint status` shows one leader and two followers.

    **Before you start:** provision [`etcd-only`](../../strands/lab-topologies.md#etcd-only) with [the strand's commands](../../strands/lab-topologies.md#provision). `ssh hopper` is mandatory, and `just gate` is not optional. You get three configured Debian guests at `.160`–`.162` and nothing else: **there is no etcd on them, and no Kubernetes anywhere in this phase.** You also need the etcd clone from [lab 1](01-two-blobless-clones.md) on [`forge`](../../strands/lab-topologies.md#build-guest).

    **Keep it running:** this cluster runs every remaining lab in the phase, through to [the capstone](29-the-capstone-writeup.md).

## Why this matters

You wire the cluster *before* [module 2.1's](../../phases/02-etcd.md#m2-1) reading, on purpose. `--initial-cluster`, `--initial-cluster-token` and `--initial-cluster-state` are the three flags [the restore drill](28-restore-from-snapshot.md) depends on. Meeting them first as "the flags that made it start" makes the restore procedure's order make sense three weeks from now.

## Setup

### 1. Fetch one release on `forge`

This phase is pinned to **etcd 3.6**. Pick the newest 3.6 patch release in the clone:

```sh
V=$(cd ~/src/etcd && git tag --sort=-v:refname | grep -E '^v3\.6\.[0-9]+$' | head -1); echo $V
```

Fetch it once, on `forge`, and copy the binaries to all three members:

```sh
cd ~ && curl -LO https://github.com/etcd-io/etcd/releases/download/$V/etcd-$V-linux-amd64.tar.gz
tar xzf etcd-$V-linux-amd64.tar.gz
for n in 160 161 162; do
  scp etcd-$V-linux-amd64/etcd etcd-$V-linux-amd64/etcdctl etcd-$V-linux-amd64/etcdutl zain@10.10.10.$n:
done
```

:white_check_mark: **Expect:** `etcd`, `etcdctl` and `etcdutl` in the home directory of each member.

**Why:** every command, flag and log line in this phase was checked against 3.6. In 3.6, `etcdutl` owns the offline commands (`snapshot restore`, `snapshot status`, `defrag --data-dir`). Newer releases (3.7 and up) remove more deprecated flags, so don't take the newest tag.

:warning: **If `echo $V` prints nothing**, your clone has no 3.6 tags yet. Run `git -C ~/src/etcd fetch --tags` and try again.

### 2. Build `etcd-dump-db` and copy it to `.160`

It ships in the source tree, not in the release tarball. [Lab 7](07-decode-a-bbolt-key.md) needs it:

```sh
git -C ~/src/etcd worktree add ~/src/etcd-$V $V      # the 3.6 tree, next to main
cd ~/src/etcd-$V/tools/etcd-dump-db && go build -o ~/etcd-dump-db .
scp ~/etcd-dump-db zain@10.10.10.160:
```

:white_check_mark: **Expect:** `~/etcd-dump-db` on `.160`. Running it with no arguments prints its usage.

**Why:** build it from the same tag you run. `main` can need a newer Go than `forge` has, and its on-disk decoding can move ahead of 3.6.

## Steps

### 1. Install the binaries on each member

```sh
sudo install -m 0755 etcd etcdctl etcdutl /usr/local/bin/
sudo mkdir -p /var/lib/etcd && sudo chown "$USER" /var/lib/etcd
```

:white_check_mark: **Expect:** `etcd --version` prints `etcd Version: 3.6.x`, the release you fetched, on all three.

### 2. Write the unit file

On `.160`, write `/etc/systemd/system/etcd.service`. The name and the `.160` addresses are the only per-member differences:

```ini
[Unit]
Description=etcd
[Service]
ExecStart=/usr/local/bin/etcd \
  --name m1 \
  --data-dir /var/lib/etcd \
  --listen-peer-urls http://10.10.10.160:2380 \
  --listen-client-urls http://10.10.10.160:2379,http://127.0.0.1:2379 \
  --initial-advertise-peer-urls http://10.10.10.160:2380 \
  --advertise-client-urls http://10.10.10.160:2379 \
  --initial-cluster m1=http://10.10.10.160:2380,m2=http://10.10.10.161:2380,m3=http://10.10.10.162:2380 \
  --initial-cluster-token academy-1 \
  --initial-cluster-state new \
  --logger zap
Restart=on-failure
[Install]
WantedBy=multi-user.target
```

Repeat on `.161` (`m2`) and `.162` (`m3`). Change `--name` and the four URLs that carry the member's own address.

:white_check_mark: **Expect:** three unit files. `--initial-cluster` is **identical on all three**.

**Why:** `--initial-cluster` is the list every member bootstraps from. Copies of it that disagree are the most common reason a hand-built cluster fails to form.

### 3. Start all three within a few seconds of each other

```sh
sudo systemctl daemon-reload && sudo systemctl enable --now etcd
journalctl -u etcd -f      # watch on one member while the others come up
```

:white_check_mark: **Expect:** a member that starts before its peers logs `prober detected unhealthy status` and `connection refused` for its peers until they arrive. Then the three elect a leader, and the log shows `elected leader`.

**Why:** those errors during bootstrap are the cluster working, not failing.

:warning: **If a member refuses to start** with `--initial-cluster has m1=... but missing from --initial-advertise-peer-urls=...`, its `--initial-advertise-peer-urls` doesn't match its own entry in `--initial-cluster`. Fix the unit file and restart.

:warning: **If the members start but never elect,** and the logs show `request cluster ID mismatch`, two copies of `--initial-cluster` (or `--initial-cluster-token`) disagree. Each member computed a different cluster ID from its own copy. Fix the files, stop all three, `rm -rf /var/lib/etcd/member` on each, and start again.

### 4. Put the endpoint list in your shell on `.160`

Every later lab uses it:

```sh
export ETCDCTL_ENDPOINTS=http://10.10.10.160:2379,http://10.10.10.161:2379,http://10.10.10.162:2379
echo 'export ETCDCTL_ENDPOINTS=...' >> ~/.bashrc     # with the real list
```

:white_check_mark: **Expect:** `echo $ETCDCTL_ENDPOINTS` prints the three URLs, and does again in a new login shell.

:warning: **Don't also pass `--endpoints`** while this variable is set. `etcdctl` exits with `conflicting environment variable is shadowed by corresponding command-line flag`. To target one member, override the variable for that command: `ETCDCTL_ENDPOINTS=http://127.0.0.1:2379 etcdctl ...`.

### 5. Check the cluster

```sh
etcdctl member list -w table
etcdctl endpoint status --cluster -w table
etcdctl endpoint health --cluster
etcdctl put /hello world && etcdctl get /hello
```

:white_check_mark: **Expect:**

- `member list` shows three `started` members, with peer and client URLs matching what you wrote.
- `endpoint status` shows exactly one row with `IS LEADER` set to `true`. `RAFT TERM` is the same on all three, and `RAFT INDEX` is the same or within one.
- `endpoint health` reports all three healthy.
- `get /hello` prints `/hello` and `world`.

## Takeaway

> A cluster forms only when every member agrees on the same `--initial-cluster` list and token, and each finds itself in that list.

## Write down

- [ ] The three member IDs from `member list`. They are hex, and stable for the life of the member. [The quorum-loss drill](27-lose-quorum.md) and [the restore](28-restore-from-snapshot.md) both reason about member IDs, not hostnames.
- [ ] The etcd version you installed.

## Clean up

```sh
etcdctl del /hello
```

**The topology stays,** for the whole phase, through to [the capstone](29-the-capstone-writeup.md). From here on, every lab deletes its own keys and leaves the cluster up.

??? info "Resource notes: no TLS, on purpose"
    **This cluster runs without TLS, and that is a stated deviation.** A real Kubernetes etcd uses client and peer certificates, and every production `etcdctl` carries `--cacert --cert --key`. Adding them here would put certificate plumbing in front of every command in the phase, for no gain against any of [the objectives](../../phases/02-etcd.md#objectives). None of them are about transport security, which is [Phase 10's](../../phases/10-security.md) subject.

    The only cost is realism. **Every command in `labs/02/` is one `--cacert/--cert/--key` triple short of the command you'd run against a kubeadm cluster's etcd.** You already saw those flags in place in [Phase 1's static-pod manifest](../01/03-static-pod-flags-vs-local-up.md).

    The topology uses 3.0GB of the [9.5GB ceiling](../../strands/lab-topologies.md#ceiling), and nothing else runs: no Kubernetes, no CNI, no MetalLB. This is the cheapest month in the curriculum and the deepest, which is why it gets four to five weeks.
