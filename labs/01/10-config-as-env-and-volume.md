<a id="config-as-env-and-volume"></a>
# The same ConfigMap, two ways in — and only one of them updates

!!! abstract "At a glance"
    **You will learn:** a ConfigMap mounted as a volume changes inside a running container, with no restart. The same ConfigMap read as an environment variable never changes. You will also see where the mounted copy really comes from.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up.

## Why this matters

Configuration reaches a container in two ways, and they behave differently when you change it. One updates in place. The other needs a rollout. The Secret mount is also a P0 primitive in disguise: a `tmpfs`, now written as a manifest field. [Lab 11](11-drop-a-capability-in-a-manifest.md) does the same for a capability drop.

## Steps

### 1. Consume one ConfigMap and one Secret both ways, in one pod

The pod reads `settings` as an env var and as a volume, and mounts the Secret `apikey`:

```yaml
env:
  - name: FROM_ENV
    valueFrom: {configMapKeyRef: {name: settings, key: colour}}
volumeMounts:
  - {name: cfg, mountPath: /etc/app}
  - {name: sec, mountPath: /etc/creds, readOnly: true}
volumes:
  - {name: cfg, configMap: {name: settings}}
  - {name: sec, secret: {secretName: apikey}}
```

Set a variable to your pod's name for the steps below:

```sh
POD=app    # use your pod's name
```

:white_check_mark: **Expect:** the pod is `Running`.

### 2. Edit the ConfigMap and watch both paths

First predict: which path shows the edit, and how long does it take? Then edit:

```sh
kubectl edit cm/settings
kubectl exec $POD -- printenv FROM_ENV
kubectl exec $POD -- cat /etc/app/colour
```

Check both paths once straight away, and again after two minutes.

:white_check_mark: **Expect:**

- The file under `/etc/app` changes within about a minute. It is not instant.
- `FROM_ENV` never changes.

**Why:** the delay is the kubelet's sync period. The env var is fixed when the process execs, and nothing can change it later. That is why config by env var means a rollout.

### 3. Look at what the mounted directory really is

```sh
kubectl exec $POD -- ls -la /etc/app
kubectl exec $POD -- readlink /etc/app/colour
```

:white_check_mark: **Expect:** two levels of symlink and a dot-directory.

Say what this indirection buys you. Be specific: what does a reader of the file see during an update?

### 4. Find the filesystem type of the Secret mount

```sh
kubectl exec $POD -- mount | grep /etc/creds
kubectl exec $POD -- df -h /etc/creds
```

:white_check_mark: **Expect:** the Secret mount is a **tmpfs**.

**Why:** the Secret never touches the node's disk. You handled this mount type by hand in [P0](../../phases/00-linux-primitives.md). Here it wears a manifest field.

### 5. Reference a key that doesn't exist

Do it twice, in two new pods: once through `configMapKeyRef`, and once through a volume `items` entry. Then look at both:

```sh
kubectl get pods
kubectl describe pod <pod-name>    # read the Events at the bottom
```

:white_check_mark: **Expect:** both pods fail, at different stages. Only one names its cause in `kubectl get pods`.

- The env case leaves the pod in `CreateContainerConfigError`. The kubelet fails while it builds the container's environment, just before the start.
- The volume case leaves the pod in `ContainerCreating`. The kubelet can't build the volume, so no container is ever created. Only the `FailedMount` event says why, and it names the missing key.

**Why:** a missing key is an error on both paths unless you mark it `optional`. A pod stuck in `ContainerCreating` looks like a slow image pull, so read the events before you wait.

### 6. Make the env reference optional

Set `optional: true` on the `configMapKeyRef`.

:white_check_mark: **Expect:** the pod starts, and the variable is simply absent.

## Takeaway

> A mounted ConfigMap updates in about a minute. An env var is fixed at exec, so changing it means a rollout.

## Write down

- [ ] The two-row update table: env and volume, whether each updates, and how fast.
- [ ] Three mappings from manifest field to P0 primitive: `resources.limits.memory` → cgroup, `secret` volume → `tmpfs` mount, and the one from [the capability drop](11-drop-a-capability-in-a-manifest.md). [The checklist](../../phases/01-operate-shallow.md#checklist) asks for at least three.

## Clean up

Delete the pod, the ConfigMap and the Secret. The topology stays up.
