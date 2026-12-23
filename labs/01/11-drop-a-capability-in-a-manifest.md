<a id="drop-a-capability-in-a-manifest"></a>
# The P0 capability drop, as a manifest field

!!! abstract "At a glance"
    **You will learn:** `securityContext.capabilities` produces exactly the bounding and effective sets you predict, if you know one rule about non-root users. You prove it by reading the sets from inside the container and decoding them with `capsh` on a node, instead of trusting the field.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up. This lab rests on [P0's capability work](../00/17-drop-a-capability.md), where you dropped one capability by hand and lost one syscall.

## Why this matters

This lab adds no new mechanism. It only changes who makes the call: the kubelet and the runtime, instead of you with `capsh`. Reading the sets back from `/proc` shows that a manifest field is just a request for a kernel primitive you already know. [Lab 10](10-config-as-env-and-volume.md) did the same for a `tmpfs` mount.

## Steps

### 1. Take a baseline from a plain pod

Read the real sets, not the documentation. The `busybox` image has no `capsh`, so read the hex masks in the pod and decode them on a node, where you used `capsh` in P0:

```sh
kubectl run plain --image=busybox --restart=Never -- sleep 3600
POD=plain
kubectl exec $POD -- grep ^Cap /proc/1/status
```

On a node:

```sh
capsh --decode=00000000a80425fb    # repeat with each hex value you see
```

:white_check_mark: **Expect:** `CapEff` and `CapBnd` are both `00000000a80425fb`, which decodes to 14 capabilities. That's not empty, and it's not root's full set either. The runtime already dropped about two thirds of the capabilities before Kubernetes said anything.

Write the default set down.

### 2. Predict, then apply, four variants

These are the fields you combine:

```yaml
securityContext:
  capabilities: {drop: [ALL], add: [NET_BIND_SERVICE]}
  runAsNonRoot: true
  runAsUser: 1000
  allowPrivilegeEscalation: false
```

Predict the sets for each variant. Then apply it as a `busybox` pod running `sleep 3600`, read `/proc/1/status` as in step 1, and decode on the node:

- `drop: [ALL]` alone.
- `drop: [ALL]` plus `add: [NET_BIND_SERVICE]`.
- `runAsNonRoot: true` with `runAsUser: 1000`, and capabilities left alone.
- All of the above together.

:white_check_mark: **Expect:**

- With `drop: [ALL]`, every `Cap` line is `0000000000000000`, and `capsh --decode` prints nothing after the `=`.
- With the `add`, `CapBnd` and `CapEff` are both `0000000000000400`: exactly one bit.
- As UID 1000 with capabilities left alone, `CapBnd` is still the default `00000000a80425fb`, but `CapEff` and `CapPrm` are all zeros.
- All together, `CapBnd` is `0000000000000400` and `CapEff` is all zeros. The `add` reached the ceiling, not the process.

**Why:** the **bounding** set is the ceiling, and the manifest sets it: `drop` lowers it, `add` raises it. Nothing inside the container can regain a capability that isn't in it. You proved this by hand in P0. A non-root process is different: when it execs, the kernel empties its effective set, unless the file has capabilities or the process has *ambient* ones. Kubernetes sets no ambient capabilities, so for UID 1000 an `add` only raises the ceiling.

### 3. Make the capability do something

First look at the rule that guards low ports, inside any of your pods:

```sh
kubectl exec $POD -- cat /proc/sys/net/ipv4/ip_unprivileged_port_start
```

:white_check_mark: **Expect:** `0`. containerd sets this in every pod's network namespace by default, so any UID can bind port 80 with no capability at all.

Put the usual floor back with a pod-level sysctl. It's a safe sysctl, so the kubelet allows it, and containerd leaves it alone once the pod sets it:

```yaml
securityContext:    # the pod's, not the container's
  sysctls: [{name: net.ipv4.ip_unprivileged_port_start, value: "1024"}]
```

With that sysctl in place, try the bind in three pods: root with `drop: [ALL]`, root with `drop: [ALL]` plus `add: [NET_BIND_SERVICE]`, and UID 1000 with the same `add`:

```sh
kubectl exec $POD -- timeout 2 nc -l -p 80
```

:white_check_mark: **Expect:**

- Root with only `drop: [ALL]` fails at once with `nc: bind: Permission denied`. That's `EACCES` from `bind(2)`: it fails at the syscall, not at admission.
- Root with the `add` binds. `nc` waits silently until `timeout` kills it.
- UID 1000 with the `add` still fails with `Permission denied`, because its effective set is empty (step 2).

**Why:** a capability only does something when the floor is there for it to lift, and when the process actually holds it. On this cluster the runtime removed the floor for you, which is why a non-root image can listen on port 80 here.

### 4. Test `allowPrivilegeEscalation: false`

Run a setuid binary inside the container, and watch it gain nothing. Then check the bit the field set:

```sh
kubectl exec $POD -- grep NoNewPrivs /proc/1/status
```

:white_check_mark: **Expect:** the setuid binary gains nothing, and `NoNewPrivs` is `1`.

### 5. Ask for non-root on a root image

Set `runAsNonRoot: true` on an image whose `USER` is root, and give no `runAsUser`.

:white_check_mark: **Expect:** the pod doesn't start, and the message names the check.

**Why:** the *kubelet* enforces `runAsNonRoot`, against the image's resolved UID, at container start. So the failure is a pod that never runs, not a rejected manifest. That matters when you diagnose from `kubectl get pods` alone.

### 6. Make the root filesystem read-only

Add `readOnlyRootFilesystem: true`, and find what breaks. Fix it with an `emptyDir` on the one path that must be writable.

:white_check_mark: **Expect:** something that writes to the root filesystem breaks. With the `emptyDir` on that path, it works again.

## Takeaway

> The bounding set is the ceiling, and `capabilities` sets it. A non-root process starts with an empty effective set, so for it `add` only raises the ceiling.

## Write down

- [ ] The four-variant table, with the decoded sets.
- [ ] The `capsh --decode` output for the added capability, and the bind results with the floor at 1024.

[The checklist](../../phases/01-operate-shallow.md#checklist) times you at three minutes on this pod, from memory. This lab is where you get it right, not where you get it fast.

## Clean up

Delete the pods. The topology stays up.
