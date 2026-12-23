<a id="one-object-read-out-of-etcd"></a>
# What is actually stored is not YAML, and not JSON either

!!! abstract "At a glance"
    **You will learn:** the bytes under `/registry/...` are protobuf with a four-byte magic prefix, not the JSON `kubectl` shows you. Keys mostly follow `/registry/<resource>/<namespace>/<name>`, and cluster-scoped keys are one segment shorter. Change one apiserver flag and the same object is stored as JSON, and you can compare the two byte for byte.

    **Before you start:** no topology. You need `forge`, [the running apiserver](05-hand-start-an-apiserver.md) and its etcd. [Lab 9](09-a-precondition-becomes-a-txn.md) showed you're looking at the same object from two sides.

## Why this matters

Lab 9 was the *revision* half of the seam between the apiserver and etcd. This is the *encoding* half, and [module 3.1's bottom-of-the-stack question](../../phases/03-api-machinery.md#m3-1). It also sets up [P10](../../phases/10-security.md): once you've read a value straight off etcd, you know exactly what encryption at rest has to protect.

## Steps

### 1. Describe the key space

Before you look at any value, list the keys and describe their shape in one sentence:

```sh
etcdctl --endpoints=http://127.0.0.1:2379 get --prefix --keys-only /registry | sort | head -40
```

Find one namespaced resource and one cluster-scoped one. Say how many segments each key has, and why they differ.

:white_check_mark: **Expect:**

- Namespaced: `/registry/configmaps/default/<name>`.
- Cluster-scoped: `/registry/namespaces/<name>`, one segment shorter.
- A few prefixes aren't the resource name. Nodes are under `/registry/minions/` and Services under `/registry/services/specs/`. They are historical names, kept so existing data stays readable. They're listed in `SpecialDefaultResourcePrefixes` in `pkg/kubeapiserver/default_storage_factory_builder.go`.

### 2. Look at the raw value of a ConfigMap

Use one whose contents you can predict:

```sh
kubectl --context=admin create configmap enc --from-literal=hello=world
etcdctl --endpoints=http://127.0.0.1:2379 get /registry/configmaps/default/enc --print-value-only | head -c 400 | xxd | head -20
```

:white_check_mark: **Expect:**

- The value starts with `6b38 7300`, which is `k8s\x00`.
- In the middle of otherwise unreadable bytes there's **readable ASCII**: the API version and kind (`v1`, `ConfigMap`), and your `hello` and `world`.

**Why:** `--print-value-only` matters here. Without it `etcdctl get` prints the key first, and the first bytes you read are `/reg`.

:warning: **Don't print a raw value to the terminal.** Always pipe it through `xxd`, `strings` or `wc -c`. A raw protobuf object can reset your terminal.

### 3. Find what writes the prefix

In `staging/src/k8s.io/apimachinery/pkg/runtime/serializer/protobuf/protobuf.go`, answer: **what is the magic prefix, what is it for, and what would the apiserver do with a value that didn't start with it?** Then look in `staging/src/k8s.io/apiserver/pkg/storage/value/`. That's the transformer layer that sits between the serializer and etcd. Find what it does to the bytes by default.

:white_check_mark: **Expect:**

- `protoEncodingPrefix` is `0x6b 0x38 0x73 0x00`. It marks the value as Kubernetes protobuf, so a decoder can recognise the encoding from the bytes alone.
- With no encryption configured, the transformer passes the bytes through unchanged.

**Why:** protobuf doesn't encrypt anything. A Secret at rest is stored as its raw bytes, not even base64, in a file anyone with the disk can read. That's what encryption at rest exists for, and why it's a *separate* feature.

### 4. Switch the storage media type

Restart the apiserver ([lab 6's](06-a-url-becomes-a-requestinfo.md) command) with one extra flag:

```
--storage-media-type=application/json
```

Then create the *same* ConfigMap again under a new name:

```sh
kubectl --context=admin create configmap enc-json --from-literal=hello=world
etcdctl --endpoints=http://127.0.0.1:2379 get /registry/configmaps/default/enc-json
```

:white_check_mark: **Expect:** plain, readable JSON, with no `k8s\x00` prefix.

### 5. Read the old object in JSON mode

Read `enc`, which was created *before* the flag change, with the apiserver still in JSON mode. Compare the sizes:

```sh
etcdctl --endpoints=http://127.0.0.1:2379 get /registry/configmaps/default/enc --print-value-only | wc -c
etcdctl --endpoints=http://127.0.0.1:2379 get /registry/configmaps/default/enc-json --print-value-only | wc -c
kubectl --context=admin get configmap enc -o yaml | head -5
kubectl --context=admin get configmap enc-json -o yaml | head -5
```

:white_check_mark: **Expect:** the JSON value is larger than the protobuf one. `kubectl` reads both without trouble.

**Why:** this is the point of step 5. The apiserver works out the encoding of each value it reads, instead of assuming its own configured one. That's what makes changing `--storage-media-type` on an existing cluster survivable at all, and it's what the magic prefix is for.

## Takeaway

> etcd holds protobuf with a `k8s\x00` prefix, readable by anyone with the disk. The apiserver recognises the encoding of each value it reads.

## Write down

- [ ] The key layouts for one namespaced and one cluster-scoped resource.
- [ ] The magic prefix in hex, and the two byte counts.
- [ ] One sentence for the P10 note: *"what is protected at rest by default is …"*.

## Clean up

```sh
kubectl --context=admin delete configmap enc enc-json
```

**Remove `--storage-media-type` from the flag set** and restart. The rest of the phase assumes the default. Check with a fresh object that the prefix is back:

```sh
kubectl --context=admin create configmap check --from-literal=x=1
etcdctl --endpoints=http://127.0.0.1:2379 get /registry/configmaps/default/check --print-value-only | head -c 8 | xxd
kubectl --context=admin delete configmap check
```

:white_check_mark: **Expect:** the dump starts `6b38 7300`.

The apiserver and etcd stay up. No topology is up.
