<a id="choose-the-workload-shape"></a>
# Five workload kinds, chosen by the property that forces the choice

!!! abstract "At a glance"
    **You will learn:** for each of five workload kinds, the one property that makes it the only correct choice. You demonstrate that property instead of asserting it. Two of the five differ in exactly one guarantee.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is still up, with `deploy/web`. Two nodes matter here, because a DaemonSet on one node teaches nothing.

## Why this matters

Picking a workload kind is a choice, and each kind exists because of one guarantee the others don't give. You won't read these controllers here. That is [P4](../../phases/04-controllers.md). Here you only need to choose the right shape and show why.

## Steps

### 1. DaemonSet: count the pods, then find the tolerations you didn't write

Deploy a DaemonSet, and check its pods against `kubectl get nodes`. Now cordon the worker. You can't add a *third* node, so do this instead: remove the toleration for the control plane's taint, and count the pods again.

Ask two questions. What scheduled these pods? Which tolerations did the controller add on its own? Compare the template you wrote with a pod it made:

```sh
kubectl get ds/agent -o jsonpath='{.spec.template.spec.tolerations}' | jq
POD=$(kubectl get pods -l app=agent -o name | head -1)    # use your DaemonSet's label
kubectl get $POD -o jsonpath='{.spec.tolerations}' | jq
```

:white_check_mark: **Expect:**

- The template holds only the tolerations you wrote, or nothing.
- Each pod carries six more that the controller injected when it created the pod: `not-ready` and `unreachable` with `NoExecute`, then `disk-pressure`, `memory-pressure`, `pid-pressure` and `unschedulable` with `NoSchedule`. A `hostNetwork` pod gets a seventh, `network-unavailable`.

**Why:** that toleration is why a DaemonSet pod still appears on a cordoned node. The tolerations you never wrote are the interesting output.

### 2. Job: watch a retry, then find when it gives up

Run a Job with `completions: 4, parallelism: 2`, and give it a command that exits non-zero one time in three. Watch the retry. Then find the two fields that decide when a Job gives up.

:white_check_mark: **Expect:** the failed pods are retried. The two give-up fields are `backoffLimit` and `activeDeadlineSeconds`.

### 3. CronJob: find where the old runs went

Schedule a CronJob at `* * * * *`. Let three runs fire, and find where the old ones went.

:white_check_mark: **Expect:** the history is bounded by `successfulJobsHistoryLimit`.

### 4. StatefulSet: show the three guarantees a Deployment doesn't give

Deploy three replicas with a headless Service. Start a `client` pod to resolve names from. Predict the scale-down order before you run the `scale` command.

```sh
kubectl run client --image=busybox --restart=Never -- sleep 3600
kubectl get pods -l app=db          # names are ordinal, not random
kubectl delete pod db-1             # comes back as db-1, same name
kubectl exec client -- nslookup db-0.db.default.svc.cluster.local   # your namespace, if not default
kubectl scale sts/db --replicas=0   # watch the order of termination
```

:white_check_mark: **Expect:**

- `db-1` comes back with the same name.
- Each pod has a stable DNS name of the form `db-0.db.<ns>.svc`.
- The StatefulSet scales **down in reverse ordinal order**.

**Why:** the stable DNS name is the real point of the headless Service. Look it up while `db-0` still exists, before the scale to zero. Give busybox's `nslookup` the full name: it sends any name with a dot as written, so `db-0.db` alone fails. [Lab 16](16-dns-from-a-pod.md) explains the search list it skips.

This lab deliberately skips `volumeClaimTemplates`. The persistence half of StatefulSet belongs to [P8](../../phases/08-storage.md), and this cluster has no provisioner. Ordering and identity are the half that belongs to P1.

### 5. Deployment: put it beside the StatefulSet

You already have `deploy/web`. Write the one sentence that tells a Deployment and a StatefulSet apart.

:white_check_mark: **Expect:** one sentence, naming the guarantee from step 4 that the Deployment lacks.

### 6. Ask the same question of all five

Give one workload to each of the five shapes. For each, ask: *what would go wrong if I used a Deployment instead?*

:white_check_mark: **Expect:** two of the five have no good answer. Saying so is the correct result.

## Takeaway

> Each workload kind exists for one guarantee. Name it by what would break if you used a Deployment instead.

## Write down

- [ ] The five-row table: the kind, its one forcing property, and the failure you'd get with a Deployment instead.

## Clean up

Delete the DaemonSet, the Job, the CronJob, the StatefulSet and the `client` pod. Check that the CronJob's leftover Jobs went with it. Keep `deploy/web`. The topology stays up.
