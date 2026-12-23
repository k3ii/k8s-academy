<a id="what-this-disk-violates"></a>
# Predict which timing this hardware breaks, then break it

!!! abstract "At a glance"
    **You will learn:** from etcd's `hardware` and `performance` docs, and **before measuring**, you name which latency expectation a 35 W i5 with a contended disk breaks. Then you make etcd log the lines that say so, and explain each one from the `fsync` placement you found in [lab 14](14-where-the-fsync-sits.md).

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up with three healthy members. Answer [module 2.5's](../../phases/02-etcd.md#m2-5) `performance` + `hardware` question first, and reread [lab 13's](13-the-ready-advance-contract.md) step 6: the raft library counts **ticks**, not milliseconds. That is the mechanism behind everything here.

## Why this matters

A cluster with plenty of CPU and RAM and a contended disk fails the way production etcd fails: as an *availability* problem that looks like a network problem. This box reproduces that, which is why the phase is worth a month on it. The habit to keep: **"etcd is slow" is not a claim until it names a histogram**: which one moved, at which quantile, against which recommended ceiling.

## Steps

### 1. Predict, in writing

Before you touch anything, write down from the docs:

- the recommended ceiling for WAL `fsync` p99, and for backend commit p99;
- the rule for deriving `--heartbeat-interval` and `--election-timeout` from RTT.

Then say which of the four numbers you expect `factory` to break first under load, and which it meets easily.

:white_check_mark: **Expect:** your notes say WAL `fsync` p99 under 10 ms and backend commit p99 under 25 ms. Heartbeat is about the round-trip time between members, and the election timeout is at least 10 × RTT (defaults: 100 ms and 1000 ms).

### 2. Measure the disk baseline

`endpoint status` will not tell you this. The histograms will:

```sh
for n in 160 161 162; do
  echo "== $n"
  curl -s http://10.10.10.$n:2379/metrics | grep -E '^etcd_disk_wal_fsync_duration_seconds_bucket' | tail -8
done
```

:white_check_mark: **Expect:** cumulative bucket counts. Most `fsync`s land in the low-millisecond buckets.

**Why:** read the buckets, not the mean. The cumulative counts show the tail, and the tail decides elections.

### 3. Measure the network

Half the derivation depends on RTT:

```sh
ping -c 20 10.10.10.161 | tail -3
curl -s http://10.10.10.160:2379/metrics | grep -E '^etcd_network_peer_round_trip_time_seconds_bucket' | tail -6
```

:white_check_mark: **Expect:** RTT well under a millisecond.

**Why:** the `10.10.10.0/24` bridge links guests on one host. Its RTT is far below anything the derivation rule cares about, so the network side is comfortable.

### 4. Make the disk the bottleneck, on the leader

Check which member leads. If it is not `.160`, move leadership there, as in [lab 11](11-find-the-leader-and-move-it.md):

```sh
etcdctl endpoint status --cluster -w table
etcdctl move-leader <member-id-of-.160>      # only if .160 is not the leader
```

Start the load:

```sh
ssh zain@10.10.10.160 'sudo dd if=/dev/zero of=/var/lib/load bs=1M count=4000 oflag=dsync' &
```

While it runs, drive writes and watch the logs on all three:

```sh
while true; do etcdctl put /slowdisk/k "$(date +%s%N)" > /dev/null || echo FAIL; done
ssh zain@10.10.10.160 'journalctl -u etcd -f'
```

:white_check_mark: **Expect:** writes slow down, and some may print `FAIL`. Warnings start to appear in the logs.

**Why:** all three guests sit on one consumer SSD. `dd` on `.160` slows `fsync` on every member, not only the leader.

### 5. Collect the log lines

There are several, and they mean different things. Capture each one verbatim and pair it with its cause:

- applying entries taking too long;
- failing to send a heartbeat on time;
- a slow read-index, or an overloaded server;
- if you push hard enough, a leader change with nothing having failed.

:white_check_mark: **Expect:** lines like these (3.6 wording):

- `apply request took too long`
- `leader failed to send out heartbeat on time; took too long, leader is overloaded likely from slow disk`
- `waiting for ReadIndex response took too long, retrying`
- `slow fdatasync`, if a single WAL sync takes more than a second.

### 6. Remove the load and let it settle

Stop the `dd` if it is still running, then:

```sh
ssh zain@10.10.10.160 'sudo rm -f /var/lib/load'
curl -s http://10.10.10.160:2379/metrics | grep -E '^etcd_server_leader_changes_seen_total'
```

Run the step 2 loop again.

:white_check_mark: **Expect:**

- WAL `fsync` p99 moved by about an order of magnitude under `dd`.
- `etcd_server_leader_changes_seen_total` may have gone up, with every member healthy the whole time.

### 7. Explain the election without the word *slow*

If you got an election, explain it as a chain:

1. The process blocks in `fsync`.
2. Its tick loop does not run.
3. The election timer is counted in ticks.
4. A member that has not heard from the leader for `election-timeout` worth of ticks starts a campaign.
5. The leader was never gone.

Say which of these steps is a design choice and which is a consequence.

:white_check_mark: **Expect:** counting time in ticks is the design choice (from [lab 13](13-the-ready-advance-contract.md)). The rest are consequences.

## Takeaway

> This hardware breaks the disk expectation, not the network one. A disk that stalls `fsync` stalls the ticks, and a stalled tick looks like a dead leader.

[The *Debugging etcd* talk](../../strands/talks.md#etcd) is the companion to this lab. Watch it while step 4 runs, not afterwards.

## Write down

- [ ] Your prediction from step 1, next to what you measured.
- [ ] The four log lines and their causes.
- [ ] The ticks-versus-milliseconds sentence from step 7. You will want it when a real cluster starts electing and every member is up.

## Clean up

```sh
etcdctl del --prefix /slowdisk/
ssh zain@10.10.10.160 'ls -l /var/lib/load'     # must say: No such file or directory
etcdctl endpoint health --cluster
```

The topology stays up.

??? info "Resource notes"
    `dd` writes 4 GB to `.160`'s 10G disk, and step 6 removes it. **Check it is gone.** A 4 GB file left behind will make [the corruption drill's](26-corrupt-a-member.md) recovery fail for a reason that has nothing to do with corruption. Nothing else is added, and no member is harmed. This drill only makes them slow.
