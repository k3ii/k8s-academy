<a id="fill-the-quota"></a>
# 2.C4 — drive it into `NOSPACE` and get it back

!!! abstract "At a glance"
    **You will learn:** crossing `--quota-backend-bytes` raises a `NOSPACE` alarm that puts the **whole cluster** into a maintenance mode: reads and deletes only. Deleting data does not clear it. The recovery has one correct order: compact, defrag, disarm. Any other order either fails or seems to work and leaves the cluster armed.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up, and the unit files no longer carry [lab 22's](22-auto-compaction-runs-without-you.md) auto-compaction flags. You need [lab 20](20-compaction-frees-no-disk.md) and [lab 21](21-defrag-frees-disk-and-blocks.md). Derive the order before you start: the alarm is about `dbSize`, compaction does not move `dbSize`, and defrag needs the free pages compaction makes. This is [drill 2.C4](../../phases/02-etcd.md#chaos).

## Why this matters

`NOSPACE` is the most common way a healthy etcd stops taking writes, and the fix people reach for first (delete some keys) does nothing for the alarm. This drill makes you do the recovery in the wrong order once, so the right order sticks. [The checklist](../../phases/02-etcd.md#checklist) asks you to do it from memory, timed.

## Setup

### 1. Set a small quota

The default quota is 2 GiB. Filling that on this hardware would take a long time and teach nothing extra, so set it low on purpose. Add this to all three unit files:

```
  --quota-backend-bytes 67108864 \
```

Restart one member at a time, with a health check between each:

```sh
for n in 160 161 162; do
  ssh zain@10.10.10.$n 'sudo systemctl daemon-reload && sudo systemctl restart etcd'
  etcdctl endpoint health --cluster
done
```

### 2. Confirm you start clean

```sh
etcdctl alarm list
etcdctl endpoint status --cluster -w json | python3 -m json.tool | grep -E 'dbSize'
```

:white_check_mark: **Expect:** `alarm list` prints nothing. `dbSize` is far below 64 MiB.

## Steps

### 1. Churn until it stops

The values are large, so you get there in minutes rather than hours:

```sh
V=$(head -c 8000 /dev/urandom | base64 -w0)
i=0
while true; do
  i=$((i+1))
  etcdctl put /quota/k "$V" > /dev/null 2>&1 || { echo "stopped at $i"; break; }
  [ $((i % 200)) -eq 0 ] && etcdctl endpoint status -w json | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["Status"]["dbSize"])'
done
```

:white_check_mark: **Expect:** `dbSize` climbs towards 67108864, then the loop prints `stopped at <n>`.

### 2. Read the failure and the alarm

```sh
etcdctl put /quota/again x
etcdctl alarm list
etcdctl endpoint status --cluster -w table
```

:white_check_mark: **Expect:**

- `put` fails with `etcdserver: mvcc: database space exceeded`.
- `alarm list` shows `memberID:<id> alarm:NOSPACE`.
- `endpoint status` shows the alarm in its `ERRORS` column, on **every** member.

**Why:** the alarm goes through Raft, so every member applies it, not just the one that filled up. From then on every member rejects anything that would add data.

### 3. Find out exactly what is still allowed

Predict each result before you run it:

```sh
etcdctl get /quota/k --keys-only        # a read
etcdctl del /quota/k                    # a delete — is a delete a write?
etcdctl compact <some-rev>              # maintenance
etcdctl put /quota/x y                  # a write
```

:white_check_mark: **Expect:**

- The read works.
- The delete **works**, and prints `1`.
- The compaction works.
- The put still fails with `database space exceeded`.

**Why:** the alarm blocks only requests that add data: `put`, a `txn` that contains a put, and lease grants. A delete is allowed so that you can clean up. But the delete freed no disk. It added a tombstone revision, and `dbSize` is the same, so the alarm stays. Deleting data is not a recovery.

### 4. Recover in the wrong order first

The failure teaches the order:

```sh
etcdctl alarm disarm
etcdctl put /quota/x y
etcdctl alarm list
```

Say what happened and why.

:white_check_mark: **Expect:** `disarm` succeeds, then the `put` fails again at once, and `alarm list` shows `NOSPACE` again.

**Why:** before each write, the member checks `dbSize` plus the write's size against the quota. Nothing about the file changed, so the first write re-raises the alarm.

### 5. Recover in the right order

```sh
REV=$(etcdctl endpoint status -w json | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["Status"]["header"]["revision"])')
etcdctl compact $REV
etcdctl endpoint status --cluster -w json | python3 -m json.tool | grep -E 'dbSize'   # still large
for n in 160 161 162; do etcdctl --endpoints=http://10.10.10.$n:2379 defrag; done
etcdctl endpoint status --cluster -w json | python3 -m json.tool | grep -E 'dbSize'   # now small
etcdctl alarm disarm
etcdctl alarm list
etcdctl put /quota/x y
```

:white_check_mark: **Expect:** `dbSize` is still large after the compaction and small after the defrags. `alarm list` is empty, and the `put` prints `OK`.

**Why:** compaction made free pages inside the file, and defrag gave them back. Reverse those two and the defrag has nothing to reclaim. Disarm comes last because it only works once `dbSize` is under the quota.

### 6. Argue for the explicit disarm

Why doesn't the alarm clear itself when `dbSize` drops? State it as a design argument, not a description.

:white_check_mark: **Expect:** an alarm that cleared itself would flap. A cluster that swings between writable and read-only is worse for every client than one that stays down until a person has looked. The explicit disarm says someone has.

## Takeaway

> `NOSPACE` is about `dbSize`. Only compaction then defrag lowers it, and only then does disarm stick.

## Write down

- [ ] The recovery as three ordered steps, each with one sentence on *why this step is here*.
- [ ] What step 3 showed: a delete is allowed, and it does not clear the alarm.
- [ ] The quota you used, and that it is not the default. [The checklist](../../phases/02-etcd.md#checklist) asks you to do the recovery from memory, timed. This write-up is what you rehearse from.

## Clean up

```sh
etcdctl del --prefix /quota/
```

Then compact and defrag once more, one member at a time as in step 5, so the remaining labs start from a small `db`.

**Remove the `--quota-backend-bytes` line from all three units** and restart one at a time. Otherwise [the corruption drill](26-corrupt-a-member.md) hits a quota you have forgotten about. The topology stays up.

??? info "Resource notes"
    **The 64 MiB quota is a deliberate change from the 2 GiB default.** It lets the drill fit in a 10G guest and one session instead of an afternoon. It changes nothing about the mechanism: the alarm, the maintenance mode and the recovery order are the same at any quota. **Say so in the write-up.** A measurement at a non-default setting is fine. A measurement whose setting is hidden is not.
