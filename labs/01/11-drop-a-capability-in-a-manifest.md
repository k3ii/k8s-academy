<a id="drop-a-capability-in-a-manifest"></a>
# The P0 capability drop, as a manifest field

!!! abstract "At a glance"
    **You will learn:** `securityContext.capabilities` produces exactly the bounding and effective sets you predict. You prove it from inside the container with `capsh --decode`, instead of trusting the field.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up. This lab rests on [P0's capability work](../00/17-drop-a-capability.md), where you dropped one capability by hand and lost one syscall.

## Why this matters

This lab adds no new mechanism. It only changes who makes the call: the kubelet and the runtime, instead of you with `capsh`. Reading the sets back from `/proc` shows that a manifest field is just a request for a kernel primitive you already know. [Lab 10](10-config-as-env-and-volume.md) did the same for a `tmpfs` mount.

## Steps

### 1. Take a baseline from a plain pod

Read the real sets, not the documentation:

```sh
POD=plain    # use your pod's name
kubectl exec $POD -- grep ^Cap /proc/1/status
kubectl exec $POD -- sh -c 'capsh --decode=$(grep CapEff /proc/1/status | cut -f2)'
```

:white_check_mark: **Expect:** the default set is not empty, and it's not root's full set either. The runtime already dropped about two thirds of the capabilities before Kubernetes said anything.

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

Predict the sets for each variant, then apply it and run the two commands from step 1:

- `drop: [ALL]` alone.
- `drop: [ALL]` plus `add: [NET_BIND_SERVICE]`.
- `runAsNonRoot: true` with `runAsUser: 1000`, and capabilities left alone.
- All of the above together.

:white_check_mark: **Expect:**

- With `drop: [ALL]`, `CapEff` is `0000000000000000`, and `capsh --decode` prints nothing after the `=`.
- With the `add`, exactly one bit is set.

**Why:** the **bounding** set is the ceiling. Nothing inside the container can regain a capability that isn't in it. You proved this by hand in P0, and it's why `add` can't escalate past what the runtime allowed.

### 3. Make the capability do something

Add `NET_BIND_SERVICE`, then bind port 80 as UID 1000. Remove the `add`, and try the same bind.

:white_check_mark: **Expect:** without the `add`, the bind fails with `EACCES` from `bind(2)`. It fails at the syscall, not at admission.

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

> The bounding set is the ceiling. `capabilities.add` can't raise a container past what the runtime allowed.

## Write down

- [ ] The four-variant table, with the decoded sets.
- [ ] The `capsh` output for the added capability.

[The checklist](../../phases/01-operate-shallow.md#checklist) times you at three minutes on this pod, from memory. This lab is where you get it right, not where you get it fast.

## Clean up

Delete the pods. The topology stays up.
