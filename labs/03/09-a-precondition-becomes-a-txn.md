<a id="a-precondition-becomes-a-txn"></a>
# `resourceVersion` is etcd's `mod_revision`, wearing a different name

!!! abstract "At a glance"
    **You will learn:** an object's `metadata.resourceVersion` **is** the etcd `mod_revision` of its key. You can read both numbers and see that they're equal. A write carrying a stale one is refused with `409 Conflict`, and every update is written with an etcd transaction that compares that revision.

    **Before you start:** no topology. You need `forge`, [the running apiserver](05-hand-start-an-apiserver.md) and its single-member etcd. You know [P2's revision model](../../phases/02-etcd.md#m2-1): `main`/`sub`, and what a `Txn` compares.

## Why this matters

The phase file calls P2 *"the store the apiserver encodes onto"*. This lab turns that phrase into a number you can check. It's P2's transaction machinery seen from the layer above, hiding under a field every Kubernetes user has seen. The difference between a `patch` that retries quietly and a `replace` that fails comes down to this one comparison.

## Steps

### 1. Create an object and read its `resourceVersion`

```sh
kubectl --context=admin create configmap rv --from-literal=a=1
kubectl --context=admin get configmap rv -o jsonpath='{.metadata.resourceVersion}{"\n"}'
```

:white_check_mark: **Expect:** one number.

### 2. Read the same key straight out of etcd

```sh
etcdctl --endpoints=http://127.0.0.1:2379 \
  get /registry/configmaps/default/rv -w json \
  | jq '.kvs[0] | {create_revision, mod_revision, version}'
```

:white_check_mark: **Expect:** `mod_revision` equals the `resourceVersion` from step 1. `create_revision` equals it too, and `version` is `1`.

**Why:** `create_revision` and `mod_revision` are equal only for an object that has never been updated.

### 3. Update it three times and watch both numbers

```sh
for i in 2 3 4; do
  kubectl --context=admin create configmap rv --from-literal=a=$i --dry-run=client -o yaml \
    | kubectl --context=admin replace -f - >/dev/null
  printf 'k8s=%s  etcd=%s\n' \
    "$(kubectl --context=admin get cm rv -o jsonpath='{.metadata.resourceVersion}')" \
    "$(etcdctl --endpoints=http://127.0.0.1:2379 get /registry/configmaps/default/rv -w json | jq -r '.kvs[0].mod_revision')"
done
```

:white_check_mark: **Expect:** the two numbers are equal on every line, not just close.

**Why:** they're the same number. The apiserver doesn't keep a counter of its own. It reports etcd's.

### 4. Force a conflict

Save an old copy, change the object, then replace it with the stale copy:

```sh
kubectl --context=admin get cm rv -o yaml > /tmp/stale.yaml
kubectl --context=admin patch cm rv --type=merge -p '{"data":{"a":"99"}}'
kubectl --context=admin replace -f /tmp/stale.yaml
```

:white_check_mark: **Expect:** the `replace` fails with `409 Conflict`: *"Operation cannot be fulfilled on configmaps "rv": the object has been modified; please apply your changes to the latest version and try again"*.

**Why:** the stale copy carries an old `resourceVersion`, and the `replace` sends it as a precondition. The generic registry's `Store.Update` (in `staging/src/k8s.io/apiserver/pkg/registry/generic/registry/store.go`) compares it with the current object's `resourceVersion`, which is its `mod_revision`, and returns this error when they differ.

### 5. Read the code that writes the `Txn`

In `staging/src/k8s.io/apiserver/pkg/storage/etcd3/store.go`, find `GuaranteedUpdate`. In v1.35 it doesn't build the transaction itself. It calls `s.client.Kubernetes.OptimisticPut(ctx, key, newData, origState.rev, …)` with `GetOnFailure: true`. The transaction is in etcd's client, vendored at `vendor/go.etcd.io/etcd/client/v3/kubernetes/client.go`. Answer: **which `clientv3.Compare` does `OptimisticPut` build, on which field, and what are the `Then` and `Else` branches?**

:white_check_mark: **Expect:**

- `If`: `clientv3.Compare(clientv3.ModRevision(key), "=", expectedRevision)`.
- `Then`: `OpPut` of the new value.
- `Else`: `OpGet(key)`. It doesn't just report failure.

**Why:** when the compare fails, etcd's transaction *returns the current value*. The apiserver then holds the fresh object without a second round trip, and `GuaranteedUpdate` runs the update again on it. A `patch` with no `resourceVersion` reapplies itself to the fresh object and succeeds. A `replace` that carries a `resourceVersion` fails the check from step 4 on the retry. The difference isn't in etcd. It's whether the caller sent a precondition it insists on.

### 6. Watch a write go through

```sh
etcdctl --endpoints=http://127.0.0.1:2379 watch --prefix /registry/configmaps/default/ -w json &
kubectl --context=admin patch cm rv --type=merge -p '{"data":{"a":"100"}}'
sleep 1; kill %1
grep -c 'ACADEMY 5-storage-write' /tmp/apiserver.log
```

:white_check_mark: **Expect:**

- One `PUT` event whose `mod_revision` is the configmap's new `resourceVersion`.
- The `ACADEMY 5` count from [lab 8](08-the-order-of-calls-in-create-go.md) doesn't grow for the patch, if you put point 5 on the create path. An update is written by `GuaranteedUpdate`, not `Create`.

**Why:** the `resourceVersion` of a *list* isn't any object's revision. It's the store's current revision, which is [what the watch cache is indexed by](33-overflow-the-ring.md).

## Takeaway

> A `resourceVersion` precondition ends up as an etcd `Txn` that compares `mod_revision`.

## Write down

- [ ] The paired numbers from step 3.
- [ ] The exact `409` sentence.
- [ ] The `file:function` of the `Compare`, and of the check that produced the `409`.
- [ ] One sentence connecting it to P2: *"a `resourceVersion` precondition is a `Txn` whose compare is …"*, completed with the field name from the source.

## Clean up

```sh
kubectl --context=admin delete configmap rv
rm /tmp/stale.yaml
```

The apiserver and etcd stay up. No topology is up.
