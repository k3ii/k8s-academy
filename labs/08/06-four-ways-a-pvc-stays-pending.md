---
type: challenge
lab: "08-06"
difficulty: Medium
exam: CKA
updated: "Dec 30, 2026"
lead: "Five new volumes, four storage classes, one pod, and every one of them Pending. Each is stuck for a different reason, and one of the reasons isn't storage at all."
categories: [Storage, Kubernetes]
tags: [pvc, storageclass, events, troubleshooting, cka]
# Tasks in the challenge panel. bin/lab check prints 8 lines; groups folds them into
# these 5 tasks (the first 4 lines are task 1).
groups: [4, 1, 1, 1, 1]
tasks:
  - "`amber`, `birch`, `cedar` and `ember` are healthy"
  - "`delta` is Bound"
  - "`orders-api` is Running with `delta` mounted"
  - "`amber` still gets at least 5Gi"
  - "No node was relabelled"
---
<a id="four-ways-a-pvc-stays-pending"></a>
# Five Claims, All Pending

=== ":material-puzzle-outline: Problem"

    You're on call, and the orders team lead sends you this message:

    > Morning! We shipped five new volumes for orders last night and every one of them is still `Pending`. So is `orders-api`. We checked the storage and it looks fine?? Can you take a look before the 10:00 standup?

    Your task is to get every claim in namespace `orders` healthy and `orders-api` running, **without touching the nodes**.

    ## Your workstation

    The [`pair`](../../strands/lab-topologies.md#pair) cluster. The Tasks panel needs the lab bridge to reach it, so open this page on hopper (`http://10.10.10.110:7171/k8s-academy/`). Or, in the academy repo on your own machine, run:

    ```sh
    bin/lab serve
    ```

    Then press **Start solving** in the Tasks panel. Without the bridge, `bin/lab up 08-06` and `bin/lab check 08-06` do the same from a terminal. Starting installs local-path-provisioner and two classes over it, `lp-now` and `lp-wait`, if they're missing, then creates the broken claims. Work on `pair-cp` with `kubectl`.

    ## The checks

    The Tasks panel re-runs these every 5 seconds, and each one turns green when its condition holds:

    1. **The four claims `amber`, `birch`, `cedar` and `ember` are healthy.** A claim passes when it is `Bound`, or when it is waiting for its first pod on a class that can actually serve it.
    2. **`delta` is `Bound`.**
    3. **`orders-api` is `Running`, with `delta` mounted at `/data`.**
    4. **`amber` still gets at least 5Gi.**
    5. **No node was relabelled.** Labelling a node to fit the pod is the cheap fix, and it isn't allowed here.

    Claim names stay the same. Everything else is fair game: recreate objects, add PVs, fix classes.

    ??? tip "Hint 1: where to look"
        Every `Pending` claim says why in its newest event. Try `kubectl -n orders get events`, or `describe` one claim at a time. You should find five different reasons.

    ??? tip "Hint 2: one of these isn't a storage problem"
        One claim is waiting on a pod. Read that pod's events, not the claim's.

    ??? tip "Hint 3: the fields you can't edit"
        `storageClassName`, `accessModes` and a pod's `nodeSelector` are immutable. `kubectl replace --force` deletes the object and recreates it from your edited YAML in one step.

    <details class="tip" data-unlock="2" markdown>
    <summary>Hint 4: unlocks when check 2 passes</summary>

    `lp-now` and `lp-wait` use the same provisioner, but only one of them works with `local-path`. If a fixed claim fails *differently*, compare the two classes' `volumeBindingMode`.

    </details>

    Compare your notes with the **Solution** tab when you're done.

=== ":material-lightbulb-outline: Solution"

    ## 1. See everything at once

    ```sh
    kubectl -n orders get pvc,pod
    ```

    ```text
    NAME                          STATUS    VOLUME   CAPACITY   ACCESS MODES   STORAGECLASS
    persistentvolumeclaim/amber   Pending
    persistentvolumeclaim/birch   Pending                                      standard
    persistentvolumeclaim/cedar   Pending                                      fast-ssd
    persistentvolumeclaim/delta   Pending                                      lp-wait
    persistentvolumeclaim/ember   Pending                                      lp-now

    NAME             READY   STATUS    RESTARTS   AGE
    pod/orders-api   0/1     Pending   0          5s
    ```

    Five claims on four classes, and one with no class at all. "The storage looks fine" isn't evidence yet.

    ## 2. Read each claim's newest event

    ```sh
    for p in amber birch cedar delta ember; do
      echo "== $p"
      kubectl -n orders get events --field-selector involvedObject.name=$p \
        -o custom-columns=REASON:.reason,MESSAGE:.message --no-headers | sort -u
    done
    ```

    ```text
    == amber
    FailedBinding          no persistent volumes available for this claim and no storage class is set
    == birch
    ProvisioningFailed     storageclass.storage.k8s.io "standard" not found
    == cedar
    ExternalProvisioning   Waiting for a volume to be created either by the external provisioner 'example.com/nope' …
    == delta
    WaitForFirstConsumer   waiting for first consumer to be created before binding
    WaitForPodScheduled    waiting for pod orders-api to be scheduled
    == ember
    ProvisioningFailed     NodePath only supports ReadWriteOnce and ReadWriteOncePod (1.22+) access modes
    ```

    That's five different reasons. Take them one at a time.

    ## 3. `amber`: no class means static PVs only

    `storageClassName: ""` doesn't mean "use the default". It means "never provision; bind to a PV I already have". None exists, so give it one:

    ```sh
    kubectl apply -f - <<'EOF'
    apiVersion: v1
    kind: PersistentVolume
    metadata: {name: orders-amber}
    spec:
      capacity: {storage: 5Gi}
      accessModes: [ReadWriteOnce]
      storageClassName: ""
      hostPath: {path: /tmp/orders-amber, type: DirectoryOrCreate}
    EOF
    ```

    `amber` goes `Bound` within seconds.

    ## 4. `birch` and `cedar`: one class missing, one with nobody serving it

    `birch` names a class that doesn't exist. The PV controller looks classes up itself, so it can say exactly that. `cedar`'s class exists, but its provisioner `example.com/nope` has no controller behind it. The PV controller hands the claim off and can only report that it's *waiting*. It can't know that nobody is listening.

    Both fixes are the same: recreate the claim on a class that works.

    ```sh
    for c in birch cedar; do
      kubectl -n orders get pvc $c -o yaml \
        | sed 's/storageClassName: .*/storageClassName: lp-wait/' \
        | kubectl replace --force -f -
    done
    ```

    Both now show `WaitForFirstConsumer`. That's healthy: local-path picks a node only when a pod arrives.

    ## 5. `delta`: the fault is in the pod

    `delta`'s event names a pod, so read the pod:

    ```sh
    kubectl -n orders describe pod orders-api | grep -A2 FailedScheduling
    ```

    ```text
    Warning  FailedScheduling  0/2 nodes are available: 1 node(s) didn't match Pod's node affinity/selector,
                               1 node(s) had untolerated taint(s).
    ```

    `nodeSelector: disktype: nvme` matches no node. Labelling a node would break the rules, so remove the selector instead:

    ```sh
    kubectl -n orders get pod orders-api -o yaml | sed '/nodeSelector:/,+1d' \
      | kubectl replace --force -f -
    ```

    The pod schedules onto the worker, local-path provisions there, and `delta` binds.

    ## 6. `ember`: a second fault behind the first

    local-path makes a directory on one node, so it can't offer `ReadWriteMany`. Switch to `ReadWriteOnce`, and on `lp-now` it fails again with `no node was specified`: an `Immediate` class asks for a volume before any pod has picked a node. You need both fixes:

    ```sh
    kubectl -n orders get pvc ember -o yaml \
      | sed -e 's/ReadWriteMany/ReadWriteOnce/' -e 's/storageClassName: .*/storageClassName: lp-wait/' \
      | kubectl replace --force -f -
    ```

    ## Summary

    | Claim | Event | Cause | Fix |
    |---|---|---|---|
    | `amber` | `FailedBinding` | `""` forbids provisioning, and no PV fits | add a PV |
    | `birch` | `ProvisioningFailed` … not found | the class doesn't exist | use a real class |
    | `cedar` | `ExternalProvisioning` | nothing serves the provisioner | use a real class, or install the driver |
    | `delta` | `WaitForPodScheduled` | the **pod** can't schedule | fix the pod |
    | `ember` | `ProvisioningFailed` from the driver | the driver refuses what was asked | ask for what it can provide |

    💡 **Key insight:** a `Pending` claim always says why, in its newest event. Read the reason before you look at anything else, and watch for the one where the reason names a pod.

    Events captured on Kubernetes 1.38 with local-path-provisioner v0.0.39. To put the cluster back:

    ```sh
    bin/lab reset 08-06
    ```

## References

- [Module 8.3 reading](../../phases/08-storage.md#m8-3): why delayed binding lives in the scheduler.
- [Persistent Volumes](https://kubernetes.io/docs/concepts/storage/persistent-volumes/) and [Storage Classes](https://kubernetes.io/docs/concepts/storage/storage-classes/). Both are on kubernetes.io, so you can use them during the exam.
- **Next:** [the CKA drill block](20-cka-drill-block.md) reruns this as a speed round, 90 seconds per claim.
