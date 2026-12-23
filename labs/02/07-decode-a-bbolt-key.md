<a id="decode-a-bbolt-key"></a>
# One raw bbolt key, decoded back to `revision{main, sub}`

!!! abstract "At a glance"
    **You will build:** a byte string copied out of an `etcd-dump-db` dump, decoded by hand into a `main` and a `sub`, with the line of `revision.go` that defines the layout cited by `file:line`.

    **Before you start:** the cluster from [lab 5](05-three-members-by-hand.md) on [`etcd-only`](../../strands/lab-topologies.md#etcd-only), and `~/etcd-dump-db` on `.160` (built in lab 5's setup). Work on `.160`. Answer [module 2.1's](../../phases/02-etcd.md#m2-1) `revision.go` reading question first: how are `main` and `sub` packed into the bbolt key bytes?

## Why this matters

**[The checklist](../../phases/02-etcd.md#checklist) asks for this as a timed item:** point at one key's revisions as raw bytes, and decode one. Do it slowly once here, so you can do it quickly later. It also shows the layout most people get backwards: the bbolt key is the *revision*, and the user's key lives inside the value.

## Setup

### 1. Write a key you can find

Give it a value long enough to spot by eye:

```sh
etcdctl put /decode/me AAAAAAAAAAAA
etcdctl put /decode/me BBBBBBBBBBBB
etcdctl put /decode/me CCCCCCCCCCCC
etcdctl get /decode/me -w json | python3 -m json.tool   # note mod_revision
```

:white_check_mark: **Expect:** `"version": 3`. Note the `mod_revision`: it is the revision of the `CCCC` write.

### 2. Take a consistent copy of the database

**Don't dump the live file.** etcd holds a lock on it, so `etcd-dump-db` waits ten seconds and fails with a timeout. Take a snapshot instead. `snapshot save` talks to exactly one member, so override the three-member endpoint list for this command:

```sh
ETCDCTL_ENDPOINTS=http://127.0.0.1:2379 etcdctl snapshot save /tmp/dump.db
```

:white_check_mark: **Expect:** `Snapshot saved at /tmp/dump.db`.

:warning: **If you see** `snapshot must be requested to one selected node, not multiple`, the override is missing.

## Steps

### 1. List the buckets

```sh
~/etcd-dump-db list-bucket /tmp/dump.db
```

:white_check_mark: **Expect:** about ten buckets, such as `alarm`, `auth`, `cluster`, `key`, `lease`, `members` and `meta`. One of them, `key`, holds everything you think of as "the data".

### 2. Find your writes in the `key` bucket

```sh
~/etcd-dump-db iterate-bucket /tmp/dump.db key --decode | grep -n 'AAAA\|BBBB\|CCCC'
```

Then run it again **without** `--decode`, and find the same rows:

```sh
~/etcd-dump-db iterate-bucket /tmp/dump.db key | grep -n 'AAAA\|BBBB\|CCCC'
```

:white_check_mark: **Expect:**

- With `--decode`: three rows like `rev={Revision:{Main:N Sub:0} tombstone:false}, value=[key "/decode/me" | val "CCCCCCCCCCCC" | ...]`, newest first.
- Without it: the same rows as `key="\x00\x00…", value="…"`. The key is a Go-quoted byte string.

**Why:** the decoded form is the tool doing for you what this lab asks you to do by hand. The raw form is your artifact.

### 3. Read the layout in `revision.go`

Take one raw key from the output: 17 or 18 bytes. Read the code for the layout, rather than guessing from the shape:

```sh
(cd ~/src/etcd && git grep -n 'revBytesLen\|func BucketKeyToBytes\|func BytesToBucketKey' -- server/storage/mvcc/revision.go)
```

Run this on `forge`. Then follow the function bodies.

:white_check_mark: **Expect:** answers to four questions:

- Bytes `0–7` carry `main`.
- Byte `8` is a `_` separator.
- Bytes `9–16` carry `sub`.
- Both are big-endian. An 18th byte, `t`, marks a tombstone.

On etcd 3.5 the file is `server/mvcc/revision.go`, and the functions are `revToBytes` and `bytesToRev`.

### 4. Decode it by hand

Paste the raw key, exactly as printed between the quotes, into a Python bytes literal:

```sh
python3 - <<'PY'
import struct
b = b"<paste the key here>"
print(struct.unpack(">q", b[0:8])[0], struct.unpack(">q", b[9:17])[0])
PY
```

The Go escapes (`\x00`, `\"`) mean the same thing in Python, so the paste works as is.

:white_check_mark: **Expect:** two integers. For the `CCCC` row, the first equals the `mod_revision` from the setup, and the second is `0`.

**Why:** matching `mod_revision` proves you split the bytes in the right place. `sub` is `0` for all three of these writes. [The next lab](08-what-sub-is-for.md) exists because that isn't always true.

### 5. Say what big-endian buys

The bucket is a B+tree ordered by these byte strings. **What does big-endian give you that little-endian would lose?** Answer in terms of what a range scan over revisions costs.

:white_check_mark: **Expect:** one or two sentences. With big-endian, byte order equals numeric order, so revisions sort correctly in the tree and "all revisions from N onward" is one contiguous scan.

## Takeaway

> The bbolt key is the revision (`main`, `_`, `sub`, big-endian). The bbolt value is a protobuf `mvccpb.KeyValue` that carries your key.

Your `CCCC` sits *inside* that value, with the key name and the revision fields around it. That's the reverse of what most people assume.

## Write down

- [ ] The raw key, the two integers, and the `revision.go` `file:line` for the encoding. That citation is one of the four [the capstone](../../phases/02-etcd.md#capstone) requires, and the easiest to get right, so get it right now.

??? question "Check yourself"
    A raw key is 18 bytes long and ends in `t`. What happened at that revision?

    ??? success "Answer"
        The key was deleted. The trailing `t` marks a tombstone.

## Clean up

```sh
rm /tmp/dump.db
etcdctl del /decode/me
```

**The topology stays.**
