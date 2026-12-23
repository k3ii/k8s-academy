<a id="what-sub-is-for"></a>
# The transaction that puts two revisions inside one

!!! abstract "At a glance"
    **You will learn:** one etcd transaction that writes two keys produces two bbolt entries with the **same `main` and different `sub`**. The client API never shows you `sub`, which is why [lab 7](07-decode-a-bbolt-key.md) had to read raw bytes.

    **Before you start:** the cluster on [`etcd-only`](../../strands/lab-topologies.md#etcd-only), with `~/etcd-dump-db` on `.160`. Work on `.160`. You need [lab 7's](07-decode-a-bbolt-key.md) decoding. Write your answer to the second half of [module 2.1's](../../phases/02-etcd.md#m2-1) `revision.go` question first: *why does `sub` exist at all? What has more than one revision inside a single transaction?* This lab demonstrates the answer.

## Why this matters

A transaction gets one revision, but it can change many keys, and bbolt needs a distinct key for each change. `sub` is how etcd squares that. This lab also shows what does and doesn't move the revision counter, which [lab 10](10-linearizable-versus-serializable.md) turns into rules about what a revision number can tell you.

## Steps

### 1. Write two keys in one transaction

```sh
etcdctl txn <<'TXN'

put /sub/a one
put /sub/b two


TXN
```

:white_check_mark: **Expect:** `SUCCESS`, then `OK` twice.

**Why:** `etcdctl txn` reads three blocks, each ended by a blank line: the compares, the operations to run on success, and the operations to run on failure. The first blank line is the empty compare block. The two at the end close the success block and the empty failure block.

:warning: **If you see** `Error: EOF`, the input is missing the last blank line.

### 2. Ask the API what revision each got

```sh
etcdctl get --prefix /sub/ -w json | python3 -m json.tool | grep -E 'key|mod_revision|create_revision'
```

:white_check_mark: **Expect:** both keys report the *same* `mod_revision`. No field in the JSON tells them apart by write order inside the transaction. (The keys are base64 in this output.)

### 3. Look underneath

```sh
ETCDCTL_ENDPOINTS=http://127.0.0.1:2379 etcdctl snapshot save /tmp/sub.db
~/etcd-dump-db iterate-bucket /tmp/sub.db key --decode | grep '/sub/'
```

:white_check_mark: **Expect:** two rows with the same `Main`, one with `Sub:0` (`/sub/a`) and one with `Sub:1` (`/sub/b`).

### 4. Find out what breaks without `sub`

On `forge`, read what the encoding does with `sub`, and ask what would happen if both writes shared one bbolt key:

```sh
(cd ~/src/etcd && git grep -n -i 'sub' -- server/storage/mvcc/revision.go)
```

:white_check_mark: **Expect:** your answer is a property of the B+tree, not of etcd: two entries with the same key in a B+tree are not two entries. The second write would overwrite the first.

### 5. Push it

First, a five-key transaction. Check that `sub` counts `0..4` in the order you wrote the keys:

```sh
etcdctl txn <<'TXN'

put /sub/k0 v
put /sub/k1 v
put /sub/k2 v
put /sub/k3 v
put /sub/k4 v


TXN
```

Repeat step 3 with a new snapshot to read the `sub` values.

Then check whether a *failed* compare uses up a revision. Note the revision and the Raft index, run a transaction whose compare is false and whose failure block is empty, and look again:

```sh
etcdctl get /sub/a -w json | grep -o '"revision":[0-9]*'
etcdctl endpoint status -w table

etcdctl txn <<'TXN'
value("/sub/a") = "wrong"

put /sub/never here


TXN

etcdctl get /sub/never
etcdctl get /sub/a -w json | grep -o '"revision":[0-9]*'
etcdctl endpoint status -w table
```

:white_check_mark: **Expect:**

- `sub` runs `0, 1, 2, 3, 4` in write order, all under one `main`.
- The failed transaction prints `FAILURE`, and `/sub/never` doesn't exist.
- The `revision` does **not** move. The `RAFT INDEX` does.

**Why:** the transaction went through Raft as a log entry, so the Raft index moved. But it changed no key, so the store's revision counter didn't. The revision counts changes to the key space, across *all* keys. The Raft index counts log entries. Neither tells you anything about one key by itself.

## Takeaway

> `sub` exists because bbolt keys must be unique, and one transaction can make several changes under one `main` revision.

That ties into the rule [lab 10](10-linearizable-versus-serializable.md) states properly, which [Phase 1 told you to defer](../01/06-resourceversion-moves.md): a revision is a position in one shared sequence. The distance between two of them, for one key, means nothing.

## Write down

- [ ] One sentence on what `sub` is for, phrased as a claim about the storage engine, not about etcd. If it doesn't mention that bbolt keys must be unique, it isn't the answer yet.
- [ ] Whether the failed transaction moved the revision, the Raft index, both or neither.

??? question "Check yourself"
    A transaction deletes one key and puts another. How many bbolt entries does it add, and what do their `main` and `sub` look like?

    ??? success "Answer"
        Two: a tombstone for the deleted key and a value for the new one. Both share one `main`. The `sub` values are `0` and `1`, in the order the operations ran.

## Clean up

```sh
rm /tmp/sub.db
etcdctl del --prefix /sub/
```

**The topology stays.**
