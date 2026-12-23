<a id="resourceversion-moves"></a>
# What a changed resourceVersion does and does not promise

!!! abstract "At a glance"
    **You will learn:** the two things a client may do with `resourceVersion`, and at least three things it may not. You demonstrate each one. One of the forbidden uses looks obviously safe, and it isn't.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, with the `objectmodel` namespace from [lab 5](05-spec-status-ownership.md). Read the *Resource Version* section for [module 1.2's reading question](../../phases/01-operate-shallow.md#m1-2), and **write your answer before you run anything**. The steps are built to catch a wrong answer, not to hand you the right one.

## Why this matters

Every object carries a `resourceVersion`, and it looks like a number you can compare. It isn't. You can use it in exactly two ways: to detect a conflicting write, and to resume a watch. Every controller in [Phase 4](../../phases/04-controllers.md) relies on the first. The second is the strongest hint yet about what the value really is in [Phase 2](../../phases/02-etcd.md).

## Steps

### 1. Watch it move

In the first terminal:

```sh
kubectl -n objectmodel get cm/settings -o yaml -w \
  | grep -E 'resourceVersion|^  [a-z]+:'
```

In the second, annotate three times:

```sh
kubectl -n objectmodel annotate cm/settings poke=1 --overwrite
kubectl -n objectmodel annotate cm/settings poke=2 --overwrite
kubectl -n objectmodel annotate cm/settings poke=2 --overwrite
```

:white_check_mark: **Expect:** the version moves on the first two commands. The third doesn't move it. Say why, in terms of what a write is.

### 2. Test whether the value is comparable

Record the `resourceVersion` of your ConfigMap and your Deployment at the same moment. Is one larger? Now annotate *only the ConfigMap* three times, and compare again.

:white_check_mark: **Expect:** you can answer two questions. Does a larger number mean *newer*? Does it mean newer **for a different object**? On this cluster, the numbers seem to say "yes" to both: after three annotations, the ConfigMap's version is larger than the Deployment's. The conventions say "no" to both. A client must treat the value as opaque, and must not compare two values for order, not even for one object.

**Why:** the numbers happen to line up because of how this apiserver stores objects. That's [Phase 2](../../phases/02-etcd.md)'s subject, not a promise. A client that relies on it breaks on any server that numbers things differently.

### 3. Use it as an optimistic-concurrency token

This is the first permitted use:

```sh
RV=$(kubectl -n objectmodel get cm/settings -o jsonpath='{.metadata.resourceVersion}')
kubectl -n objectmodel annotate cm/settings other=1 --overwrite     # someone else writes
kubectl -n objectmodel replace -f <(kubectl -n objectmodel get cm/settings -o json \
  | jq --arg rv "$RV" '.metadata.resourceVersion=$rv | .data.k="v"')
```

:white_check_mark: **Expect:** the `replace` fails with a `Conflict` that names the object.

**Why:** that error is the whole reason the field is in every object. Controllers rely on it to avoid lost updates.

### 4. Use it as a watch cursor

This is the second permitted use. Take a version, make three changes, then start a watch *from* that version and count the events:

```sh
RV=$(kubectl -n objectmodel get cm/settings -o jsonpath='{.metadata.resourceVersion}')
kubectl -n objectmodel annotate cm/settings poke=3 --overwrite
kubectl -n objectmodel annotate cm/settings poke=4 --overwrite
kubectl -n objectmodel annotate cm/settings poke=5 --overwrite
kubectl get --raw "/api/v1/namespaces/objectmodel/configmaps?watch=1&resourceVersion=$RV" | head -3
```

:white_check_mark: **Expect:** the watch replays the changes you made after `$RV`.

**Why:** so the value is a *position in a stream*.

### 5. Do the forbidden thing on purpose

Try `resourceVersion=1`, then a very large number:

```sh
kubectl get --raw "/api/v1/namespaces/objectmodel/configmaps?watch=1&resourceVersion=1" | head -3
kubectl get --raw "/api/v1/namespaces/objectmodel/configmaps?resourceVersion=99999999999"
```

The second is a list, not a watch. A watch from a version the server hasn't reached is accepted, and then waits in silence for events that never come.

:white_check_mark: **Expect:**

- `resourceVersion=1` gets one `ERROR` event with code `410` and the message `too old resource version`. The server no longer keeps history that far back.
- The very large number fails after a few seconds with `Too large resource version: 99999999999, current: …`. The server has never reached that version.

**Why:** the number is opaque to you and meaningful to the server. *You may not do arithmetic on it.* That's the rule the whole section exists to state.

## Takeaway

> `resourceVersion` is opaque to you. Use it to detect a conflicting write and to resume a watch, and never do arithmetic on it.

## Write down

[The checklist](../../phases/01-operate-shallow.md#checklist) asks for the rule. The errors are what make it yours.

- [ ] The two permitted uses and the three forbidden ones, one sentence each.
- [ ] The error message you actually got for each case you tested.

## Clean up

```sh
kubectl -n objectmodel annotate cm/settings poke- other-
```

Keep the `objectmodel` namespace for [lab 7](07-stomp-the-status.md). **Keep the topology up.**
