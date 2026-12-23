<a id="resume-a-watch-from-a-revision"></a>
# A watch that starts in the past

!!! abstract "At a glance"
    **You will learn:** a watch opened with `--rev=N` replays every event from `N` onward before it delivers anything live. The revision a client passes to resume is the number behind the `resourceVersion` you met in [P1](../01/06-resourceversion-moves.md). The whole Kubernetes control plane is a client of this mechanism.

    **Before you start:** [`etcd-only`](../../strands/lab-topologies.md#etcd-only) is up. Answer [module 2.3's](../../phases/02-etcd.md#m2-3) `api` doc question first: how does a client *resume* a watch, and what does it pass?

## Why this matters

Every Kubernetes informer lists, then watches from the revision of its list, and resumes from the last revision it saw when the stream breaks. If the resume rule is off by one, a controller silently drops or repeats an event on every reconnect. This lab finds the rule by experiment. It also shows the two ends of the revision range: the future, which waits, and the compacted past, which [lab 18](18-compact-under-a-live-watcher.md) shows is a cliff.

## Steps

### 1. Make some history after a known revision

```sh
R=$(etcdctl put /w/start x -w json | python3 -c 'import sys,json; print(json.load(sys.stdin)["header"]["revision"])')
echo $R
for i in $(seq 1 5); do etcdctl put /w/k$i "$i"; done
etcdctl del /w/k3
```

:white_check_mark: **Expect:** `R` is a number. Then five `OK` lines and a `1` for the delete. `/w/start` is at revision `R`, `k1` to `k5` are at `R+1` to `R+5`, and the delete is at `R+6`.

### 2. Open a watch from `R`

```sh
etcdctl watch --prefix /w/ --rev=$R
```

Leave it running. In a second terminal, write a live key:

```sh
etcdctl put /w/k9 live
```

:white_check_mark: **Expect:** a burst of seven events at once, then `/w/k9` when you write it. Each event prints as three lines: the type (`PUT` or `DELETE`), the key, and the value.

**Why:** the replay arrives as ordinary events, the same shape as live ones. Nothing marks the boundary between history and now.

### 3. Read the event stream carefully

The default output doesn't print revisions. You know them from step 1. To see them on the wire, stop the watch and rerun it with `-w json`, and read `mod_revision` in each event (keys and values are base64 there). Answer three questions:

- Is the delete replayed as an event, or as an absence?
- Is `/w/k1`'s *value* in the event, or only its key?
- Does the replay include the write at revision `R` itself, or start after it?

The third one has cost people a lot of time. Test it, don't assume.

:white_check_mark: **Expect:**

- The delete is a `DELETE` event for `/w/k3`, with an empty value. Add `--prev-kv` to the watch to see the value it removed.
- `/w/k1`'s value `1` is in the event.
- The replay **includes** `/w/start` at revision `R`. `--rev` is inclusive.

### 4. Resume the way a client would

Stop the watch. Note the revision of the last event you received, and restart from **that** revision:

```sh
etcdctl watch --prefix /w/ --rev=<last-seen>
```

Do you get the last event twice, or not at all? One is a duplicate and one is a lost update. Which you get decides whether a resuming client must add one.

:white_check_mark: **Expect:** the last event arrives **again**. Resuming from the last-seen revision gives a duplicate.

**Why:** `--rev` is inclusive, so a client resumes from *last-seen + 1*. The Kubernetes apiserver does this for you: a watch at `resourceVersion=X` opens an etcd watch at `X+1` (`WithRev(wc.initialRev + 1)` in the apiserver's `storage/etcd3/watcher.go`). Get this wrong in a controller that talks to etcd directly, and it repeats an event on every reconnect. Get it wrong the other way, and it silently drops one.

### 5. Ask for the future

```sh
etcdctl watch --prefix /w/ --rev=999999999
```

In the second terminal, write a key. Say what the server did with a revision that doesn't exist yet.

:white_check_mark: **Expect:** no error, and no event. The watch stays open and waits.

**Why:** the server accepts a future start revision and holds back every event below it. One end of the range is open. The other end, the compacted past, is [a cliff](18-compact-under-a-live-watcher.md), and [module 2.3](../../phases/02-etcd.md#m2-3) is about the cliff.

### 6. Match what you saw to the API

On `forge`:

```sh
(cd ~/src/etcd && git grep -n 'start_revision' -- Documentation/ api/ | head)
```

:white_check_mark: **Expect:** `start_revision` in the `WatchCreateRequest` definition (`api/etcdserverpb/rpc.proto`), described as an optional, inclusive starting revision.

## Takeaway

> `--rev` is inclusive. A client that resumes a watch passes *last-seen + 1*.

A client that needs to act only on live events must work out the boundary itself, from the revision it started at. That's what an informer's list-then-watch does, and why it lists first instead of watching from `0`.

## Write down

- [ ] The answer to step 4 as a rule: *"resume from X, because Y"*. [P4](../../phases/04-controllers.md) builds an informer on exactly this and assumes you have the rule.
- [ ] How a client tells replayed events from live ones, given that the stream doesn't mark the boundary.

## Clean up

Stop any watch still running, then:

```sh
etcdctl del --prefix /w/
```

The topology stays up for the next lab.
