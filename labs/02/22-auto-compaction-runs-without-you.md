<a id="auto-compaction-runs-without-you"></a>
# History that disappears while you are not looking

!!! abstract "At a glance"
    **You will learn:** with auto-compaction on, revisions become unreadable on a schedule you set and then forgot. Nobody types anything, and the log line is one most people never read. That is why `ErrCompacted` in production is usually nobody's fault and everybody's surprise.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up with three healthy members. You will edit the unit files and restart all three members, then put them back. Answer [module 2.4's](../../phases/02-etcd.md#m2-4) `maintenance` doc question first.

## Why this matters

Every compaction so far in this phase was one you typed. This one runs on its own. A Kubernetes cluster has the same thing from a different place: kube-apiserver compacts etcd every 5 minutes by default (`--etcd-compaction-interval`). Either way, a client that reconnects and asks to resume from an old revision is told the revision is gone, and four layers up [that is a full relist](19-the-chain-four-layers-up.md).

## Steps

### 1. Check what the members run with now

```sh
etcdctl get / --prefix --keys-only | head -1     # anything, to have a baseline revision
for n in 160 161 162; do ssh zain@10.10.10.$n 'grep -c auto-compaction /etc/systemd/system/etcd.service'; done
```

:white_check_mark: **Expect:** `0` from all three.

**Why:** `--auto-compaction-retention` defaults to `0`, which means off. Everything you have seen so far was a store that keeps history until told otherwise.

### 2. Turn on periodic auto-compaction

Add these lines to all three unit files, with a window short enough to watch:

```
  --auto-compaction-mode periodic \
  --auto-compaction-retention 1m \
```

Restart **one member at a time**, and wait for each to rejoin before the next:

```sh
for n in 160 161 162; do
  ssh zain@10.10.10.$n 'sudo systemctl daemon-reload && sudo systemctl restart etcd'
  etcdctl endpoint health --cluster
done
```

:white_check_mark: **Expect:** all three endpoints `healthy` after each restart.

**Why:** two of three is a quorum, and one of three is not. It is the same discipline [lab 21](21-defrag-frees-disk-and-blocks.md) needed for defrag.

### 3. Make history and mark a spot

```sh
etcdctl put /auto/k v0
OLD=$(etcdctl endpoint status -w json | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["Status"]["header"]["revision"])')
for i in $(seq 1 200); do etcdctl put /auto/k "v$i" > /dev/null; done
etcdctl get /auto/k --rev=$OLD
```

:white_check_mark: **Expect:** the read at `$OLD` works and returns `v0`.

### 4. Wait, and retry the same read

Do nothing else. Retry every 30 seconds:

```sh
while true; do date; etcdctl get /auto/k --rev=$OLD; sleep 30; done
```

:white_check_mark: **Expect:** the read works for a while. Then, with nothing typed in between, it fails with `etcdserver: mvcc: required revision has been compacted`, the same error as in [lab 6](06-ten-writes-and-a-compaction.md) and [lab 18](18-compact-under-a-live-watcher.md).

### 5. Find the evidence

```sh
ssh zain@10.10.10.160 'journalctl -u etcd --since "-10 min" --no-pager | grep -i compact'
curl -s http://10.10.10.160:2379/metrics | grep -E 'compact'
```

:white_check_mark: **Expect:**

- `starting auto periodic compaction` and `completed auto periodic compaction` log lines, each with a `revision`.
- Compaction metrics that have moved, with no operator behind them.

**Why:** the log line exists, but it is unremarkable. The failure lands on a client that did nothing wrong.

### 6. Compare the revision mode

Switch to `--auto-compaction-mode revision --auto-compaction-retention 100`, and restart one member at a time. Then answer **without running it**: with a cluster taking 10 writes a second, how much history does each mode keep?

:white_check_mark: **Expect:**

- Periodic, `1m`: about one minute of history, which is about 600 revisions at 10 writes a second.
- Revision, `100`: about 100 revisions, which is about 10 seconds. (The revision compactor checks every 5 minutes, so the window grows between runs.)

**Why:** a time window keeps *N minutes* whatever the load. A write storm makes many more revisions inside the window, so the disk grows. A count window keeps *N revisions* whatever the time, so the same storm shrinks the window to seconds. **The mode that protects a slow consumer is not the mode that protects a full disk.** You have to say which problem you are configuring for.

### 7. Put the units back

Remove both auto-compaction lines from all three units, so they match [lab 5](05-three-members-by-hand.md). Restart one at a time, as in step 2.

:white_check_mark: **Expect:** step 1's `grep -c` prints `0` on all three, and all three members are `healthy`.

## Takeaway

> Auto-compaction deletes history on a timer. A client that comes back later than the retention window gets `ErrCompacted`, and nobody did anything wrong.

## Write down

- [ ] The two modes, what each keeps, and which failure each defends against. One sentence per mode.
- [ ] The number worth carrying: with retention `R` and a client that can be offline for `D`, what must be true of `R` and `D` for the client to resume without a relist?

## Clean up

```sh
etcdctl del --prefix /auto/
for n in 160 161 162; do ssh zain@10.10.10.$n 'grep -c auto-compaction /etc/systemd/system/etcd.service'; done
```

**Confirm all three unit files no longer carry the auto-compaction flags.** An auto-compaction you forgot about will delete the history [lab 23](23-fill-the-quota.md) is trying to build up, and you will not connect the two. The topology stays up.

??? info "Resource notes"
    Nothing is added. The lab costs three rounds of rolling restarts.
