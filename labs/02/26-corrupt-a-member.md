<a id="corrupt-a-member"></a>
# 2.C1 — write garbage into one page and find out who notices

!!! abstract "At a glance"
    **You will learn:** a member whose `db` is changed in the middle of the file **starts normally and serves reads**, and nothing notices until something compares hashes across members. A member whose first pages are wrecked does not open at all. Two corruptions, two very different failure shapes, and the quiet one is the dangerous one.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up with three healthy members, and `/var/lib/load` from [lab 25](25-what-this-disk-violates.md) is gone. `.162` is the victim; `.160` and `.161` carry the cluster. Answer [module 2.5's](../../phases/02-etcd.md#m2-5) `corrupt.go` and v3.5-postmortem question first: what does `corrupt.go` compare across members, and what would a `dd` into one member's `db` do to it? This is [drill 2.C1](../../phases/02-etcd.md#chaos) and [manual drill 2](../../strands/chaos.md#manual-drills).

## Why this matters

bbolt keeps a checksum on its two meta pages and nowhere else. A changed byte inside a data page is trusted as written. A member in that state answers reads, takes part in Raft, votes, and can be elected leader, while **serving different answers depending on which member you reach**. That is the class of bug the v3.5 postmortem is about, and why the detector is a cross-member hash comparison rather than a checksum on the read path.

## Setup

### 1. Write something you can recognise, and hash it

```sh
for i in $(seq 1 500); do etcdctl put /corrupt/k$i "value-$i" > /dev/null; done
etcdctl endpoint hashkv --cluster -w table
```

:white_check_mark: **Expect:** three rows with the same `HASH` and the same `HASH REVISION`.

**Why:** that agreement is the signal. Before you break it, write down what it is a hash *of*, from `corrupt.go`.

## Steps

### 1. Stop the victim

```sh
ssh zain@10.10.10.162 'sudo systemctl stop etcd; ls -l /var/lib/etcd/member/snap/db'
```

:white_check_mark: **Expect:** `etcd` stopped, and the `db` file size. Note it.

### 2. Corruption A: change one value in the middle of the file

Find where one value sits in the file, and overwrite it in place with bytes of the same length:

```sh
ssh zain@10.10.10.162 'sudo grep -abo "value-250" /var/lib/etcd/member/snap/db'
ssh zain@10.10.10.162 'for OFF in $(sudo grep -abo "value-250" /var/lib/etcd/member/snap/db | cut -d: -f1); do
  printf "VALUE-250" | sudo dd of=/var/lib/etcd/member/snap/db bs=1 seek=$OFF conv=notrunc status=none; done'
```

:white_check_mark: **Expect:** `grep` prints one or more `<offset>:value-250` lines. Old copies can sit in free pages, which is why the loop overwrites every match.

**Why:** `conv=notrunc` matters. Without it, `dd` truncates the file, which is a different and far more obvious fault. Keeping the same length keeps the page's structure intact, so bbolt has nothing to object to. A whole page of random bytes is different: it breaks the page header, and etcd is likely to crash when it reads that page (at the latest at startup, when it reads every key to rebuild its index). That is a loud failure, not a quiet one.

### 3. Start it and watch what does **not** happen

```sh
ssh zain@10.10.10.162 'sudo systemctl start etcd'
etcdctl endpoint health --cluster
etcdctl endpoint status --cluster -w table
```

:white_check_mark: **Expect:** all three `healthy`, and a normal status row for `.162`. No alarm, no error.

### 4. Go looking for it

```sh
etcdctl --endpoints=http://10.10.10.160:2379 get /corrupt/k250 --print-value-only
etcdctl --endpoints=http://10.10.10.162:2379 get /corrupt/k250 --print-value-only
etcdctl endpoint hashkv --cluster -w table
ssh zain@10.10.10.162 'journalctl -u etcd -n 60 --no-pager | grep -iE "corrupt|mismatch|hash|panic"'
```

:white_check_mark: **Expect:**

- `.160` returns `value-250`. `.162` returns `VALUE-250`, even for this linearizable read.
- `hashkv` shows `.162` with a different hash at the same revision.
- The journal shows nothing.

**Why:** a linearizable read checks that the member is up to date with the log, then reads its own `db`. Nothing re-checks the data.

### 5. Turn the detector on, and restart the victim

Check which spelling your binary accepts:

```sh
ssh zain@10.10.10.162 'etcd --help 2>&1 | grep -iE "corrupt|feature-gates"'
```

**Read that output rather than trusting any document, including this one.** [The chaos strand](../../strands/chaos.md#manual-drills) names `--experimental-initial-corrupt-check`. That is the 3.5 spelling. In 3.6 it is deprecated in favour of `--feature-gates=InitialCorruptCheck=true`, and it is due to go in 3.7. Which one this binary takes is a fact about the release you installed in [lab 5](05-three-members-by-hand.md). This is [the archaeology standard](../../strands/source-archaeology.md#drills) applied to a flag instead of a path.

Add the flag your binary accepts to `.162`'s unit, and restart it:

```sh
ssh zain@10.10.10.162 'sudo systemctl daemon-reload && sudo systemctl restart etcd'
ssh zain@10.10.10.162 'journalctl -u etcd -n 40 --no-pager | grep -iE "corrupt|inconsisten"'
```

:white_check_mark: **Expect:** `.162` refuses to serve. Its log says it `found data inconsistency with peers`, and the unit keeps failing.

**Why:** at boot, the check asks the peers for their hash at its own revision and compares. The periodic check (`--corrupt-check-time`, `--experimental-corrupt-check-time` in 3.5) does the same while running, and raises a `CORRUPT` alarm.

### 6. Corruption B: the first pages

Restore the member first, using [the remove-and-re-add procedure](24-the-on-disk-trio.md). Then overwrite the first two pages:

```sh
ssh zain@10.10.10.162 'sudo systemctl stop etcd; sudo dd if=/dev/urandom of=/var/lib/etcd/member/snap/db bs=4096 seek=0 count=2 conv=notrunc; sudo systemctl start etcd'
ssh zain@10.10.10.162 'journalctl -u etcd -n 30 --no-pager'
```

Say why this one is caught at once and the other was not, in terms of what bbolt reads first.

:white_check_mark: **Expect:** etcd fails to start. The log shows a panic opening the backend, with bbolt's `invalid database` or `checksum error`.

**Why:** pages 0 and 1 are bbolt's two meta pages. bbolt reads them first, and each has a magic number and a checksum. If only page 0 is bad, bbolt falls back to page 1 and opens anyway. That is why this step overwrites two pages, not one.

### 7. Recover

Remove the member, wipe its data dir, add it back, and start it with `--initial-cluster-state existing`, as in [lab 24](24-the-on-disk-trio.md). Then:

```sh
etcdctl endpoint hashkv --cluster -w table
```

:white_check_mark: **Expect:** three matching hashes again.

## Takeaway

> Corruption that keeps the page structure is invisible until something compares hashes across members. Corruption of the meta pages is caught the moment bbolt opens the file.

**`etcdctl check` is not a corruption check.** It is `check perf` and `check datascale`, which are benchmarks. [The chaos strand](../../strands/chaos.md#manual-drills) invites the wrong command here. The corruption tooling is `etcdctl endpoint hashkv`, the corrupt-check flags from step 5, and the `CORRUPT` alarm. Note the difference in your write-up; it is the kind of thing that costs an hour during an incident.

## Write down

- [ ] What `corrupt.go` compares, and how often.
- [ ] The two failure shapes, and what detected each.
- [ ] The flag spelling your binary accepts. [The checklist](../../phases/02-etcd.md#checklist) asks for the corruption signal; the two-shapes contrast is what makes it stick.

## Clean up

```sh
etcdctl del --prefix /corrupt/
etcdctl endpoint hashkv --cluster -w table
```

Remove the corrupt-check flag from `.162`'s unit if you want all three identical again. Confirm `hashkv` agrees on all three. The topology stays up: [the quorum-loss drill](27-lose-quorum.md) needs all three healthy to start.

??? info "Resource notes"
    No resource cost. The remove-and-re-add in step 7 copies the whole store to `.162`, which takes seconds on a small store. Before [lab 23's](23-fill-the-quota.md) clean-up it would have taken minutes. On a real cluster that is a real consideration, and the reason recovery plans state a store size.
