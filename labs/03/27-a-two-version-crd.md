<a id="a-two-version-crd"></a>
# Two served versions, one stored, no webhook yet

!!! abstract "At a glance"
    **You will build:** a `widgets.academy.k3ii.dev` CRD that serves `v1` and `v2`, with `v1` as the storage version, structural schemas on both, and one CEL validation rule. It works *before* any conversion exists, so what the conversion webhook adds later is a visible difference, not an assumption.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued from [lab 26](26-3c1-corrupt-a-cabundle.md). You reuse the CEL from [lab 16](16-a-policy-with-no-webhook.md): `x-kubernetes-validations` uses the same expression language.

## Why this matters

A CRD with two versions and no conversion looks fine until you read an object through the other version. Seeing exactly what goes wrong is the *problem statement* for [the conversion webhook in lab 28](28-the-conversion-webhook.md). [Module 3.4's reading](../../phases/03-api-machinery.md#m3-4) is the KEP trio behind it.

## Steps

### 1. Define two versions with the same information, shaped differently

Conversion between these is interesting, not mechanical: `v1` has a `size`, `v2` has `dimensions`.

```sh
kubectl apply -f - <<'YAML'
apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata: {name: widgets.academy.k3ii.dev}
spec:
  group: academy.k3ii.dev
  names: {plural: widgets, singular: widget, kind: Widget, shortNames: [wg]}
  scope: Namespaced
  versions:
    - name: v1
      served: true
      storage: true
      schema:
        openAPIV3Schema:
          type: object
          properties:
            spec:
              type: object
              required: [size]
              properties:
                size:
                  type: string
                  enum: [small, medium, large]
              x-kubernetes-validations:
                - rule: "has(self.size)"
                  message: "placeholder — replace with a rule of your own"
    - name: v2
      served: true
      storage: false
      schema:
        openAPIV3Schema:
          type: object
          properties:
            spec:
              type: object
              required: [dimensions]
              properties:
                dimensions:
                  type: object
                  required: [width, height]
                  properties:
                    width:  {type: integer, minimum: 1}
                    height: {type: integer, minimum: 1}
YAML
```

Then replace the placeholder rule with one that means something: *"width and height must not both be 1"* on `v2`, or a constraint on `size`. The point is to have written a CEL rule into a schema, not to have copied this one.

:white_check_mark: **Expect:** the CRD is created and becomes `Established`.

:warning: **If the apply fails with `undefined field`,** your rule names a field the schema doesn't declare. CEL rules are compiled against the structural schema when the CRD is written, so a typo is caught here, not on the first Widget.

### 2. Create a `v1` Widget and read it back as `v1`

Create a Widget with `spec.size: large` in `tenant`, then:

```sh
kubectl -n tenant get widgets.v1.academy.k3ii.dev -o yaml
```

:white_check_mark: **Expect:** the object as you wrote it.

### 3. Read the same object as `v2`

Predict what happens first. Then:

```sh
kubectl -n tenant get widgets.v2.academy.k3ii.dev -o yaml
```

:white_check_mark: **Expect:** the object comes back with `apiVersion: academy.k3ii.dev/v2` and `spec: {}`. `size` is gone, and there's no `dimensions`.

**Why:** with no conversion strategy, the CRD uses `None`, which only rewrites `apiVersion`. Then the apiserver prunes the result with the **`v2` schema**, which doesn't know `size`. So the object you get has lost its data and fails its own `v2` schema (it has no `dimensions`). The apiserver serves it anyway, because **validation happens on write, not on read.** That's the failure conversion webhooks exist to prevent.

### 4. Create a `v2` Widget

Create a Widget through `v2`, with `spec.dimensions` set, and read it back both ways.

:white_check_mark: **Expect:** the create succeeds, but both reads show `spec: {}`. The `dimensions` are gone.

**Why:** the object was validated against the `v2` schema, then converted to `v1` for storage by `None`. The `v1` schema doesn't know `dimensions`, so they were **pruned** before the write reached etcd. Nothing re-checks `v1`'s `required: [size]` on the way in.

### 5. Ask the CRD what it thinks its own state is

```sh
kubectl get crd widgets.academy.k3ii.dev -o jsonpath='{.status.storedVersions}{"\n"}'
kubectl get crd widgets.academy.k3ii.dev -o jsonpath='{.status.conditions}' | jq -r '.[].type'
kubectl api-resources --api-group=academy.k3ii.dev
kubectl explain widget.spec --api-version=academy.k3ii.dev/v2
```

:white_check_mark: **Expect:** `storedVersions` is `["v1"]`. The conditions include `NamesAccepted` and `Established`.

**Why:** `storedVersions` is a *list*, and entries are never removed automatically. You can't drop a version from `spec.versions` while it's still in `storedVersions`, and clearing it is a deliberate migration step. That's why `storage: true` is a decision, not a formality.

### 6. Look at the keys in etcd

```sh
etcdctl_on_cp() { ssh zain@10.10.10.130 "sudo ETCDCTL_API=3 etcdctl \
  --cacert /etc/kubernetes/pki/etcd/ca.crt --cert /etc/kubernetes/pki/etcd/server.crt \
  --key /etc/kubernetes/pki/etcd/server.key $*"; }
etcdctl_on_cp get --prefix --keys-only /registry/academy.k3ii.dev
```

:white_check_mark: **Expect:** one key per Widget under `/registry/academy.k3ii.dev/widgets/tenant/`, whichever version you created it through.

**Why:** there's one stored copy per object, always in the storage version. Every other version is computed on the way in or out.

## Takeaway

> `conversion: None` changes `apiVersion` and nothing else, and pruning then removes whatever the other schema doesn't know. Two versions with different shapes need a real conversion.

## Write down

- [ ] What `conversion: None` actually does.
- [ ] The pruning you saw, on both the `v1` object read as `v2` and the `v2` object.
- [ ] One sentence on why `storedVersions` can't be edited casually.

Write these as the problem statement for [the conversion webhook](28-the-conversion-webhook.md).

## Clean up

```sh
kubectl -n tenant delete widgets.academy.k3ii.dev --all
```

**Keep the CRD.** [The conversion webhook](28-the-conversion-webhook.md) attaches to it. The topology stays up.
