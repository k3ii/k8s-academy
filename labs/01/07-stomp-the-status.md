<a id="stomp-the-status"></a>
# Write a lie into status and time the correction

!!! abstract "At a glance"
    **You will learn:** a controller overwrites a hand-edited `status` within seconds. You can name the controller that did it, and the two values it compared to decide.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up, with the `objectmodel` namespace from [lab 5](05-spec-status-ownership.md).

## Why this matters

A controller doesn't remember what it did. Every time, it compares what it wants with what it sees. Here you write a false status and watch the controller fix it. Then you stop the controller and watch the lie survive. Removing the comparer makes the comparison visible. [The checklist](../../phases/01-operate-shallow.md#checklist) asks why deleting a Pod under a Deployment achieves nothing. This is the same answer, reached from the other side.

## Steps

### 1. Scale `web` to 3 and let it settle

```sh
kubectl -n objectmodel scale deploy/web --replicas=3
kubectl -n objectmodel rollout status deploy/web
```

:white_check_mark: **Expect:** `deployment "web" successfully rolled out`.

### 2. Predict, in writing

If you set `status.replicas` to `99`, how long until something corrects it? What corrects it?

### 3. Write the lie through the status subresource

Don't use `kubectl edit`. It silently drops the field.

```sh
kubectl -n objectmodel get deploy/web --subresource=status -o json \
  | jq '.status.replicas=99 | .status.readyReplicas=99' \
  | kubectl replace --subresource=status -f -
```

Straight away, read the value. Repeat the command until it changes, and time the correction:

```sh
kubectl -n objectmodel get deploy/web -o jsonpath='{.status.replicas}'
```

:white_check_mark: **Expect:** it reads `99` briefly, then goes back to `3` within single-digit seconds.

### 4. Look at what didn't change

```sh
kubectl -n objectmodel get deploy/web -o yaml | grep -A6 'observedGeneration'
kubectl -n objectmodel get events --sort-by=.lastTimestamp | tail
```

:white_check_mark: **Expect:** `metadata.generation` did **not** move when you wrote status.

**Why:** only spec writes bump `generation`. The controller compares it with `status.observedGeneration` to decide whether the status it sees describes the spec it sees. That pair of integers is the level-triggered loop.

### 5. Stop the controller, then lie again

Use [the same directory trick as lab 4](04-static-pod-blip.md), this time as an on/off switch. On `.130`:

```sh
sudo mv /etc/kubernetes/manifests/kube-controller-manager.yaml /root/
```

Repeat step 3.

:white_check_mark: **Expect:** the lie persists. Nothing corrects it while the controller is stopped.

Now put the manifest back:

```sh
sudo mv /root/kube-controller-manager.yaml /etc/kubernetes/manifests/
```

:white_check_mark: **Expect:** the correction lands as soon as the controller returns.

### 6. Try a Pod and a Node

Try the same kind of edit against a **Pod**'s `status.phase` and a **Node**'s `status.conditions`.

:white_check_mark: **Expect:** the kubelet corrects one of them on its next sync. The other has a much less pleasant failure mode if you get it wrong. That's why you do this on a lab cluster.

## Takeaway

> A controller doesn't remember what it did. It compares what it wants with what it sees, every time.

## Write down

- [ ] Which controller corrected each of the three objects.
- [ ] The two values it compared.

## Clean up

```sh
kubectl delete ns objectmodel
sudo ls /etc/kubernetes/manifests/kube-controller-manager.yaml
```

Confirm on `.130` that the controller-manager manifest is back in place before you leave. **Keep the topology up.**
