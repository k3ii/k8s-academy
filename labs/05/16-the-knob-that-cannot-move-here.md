<a id="the-knob-that-cannot-move-here"></a>
# `percentageOfNodesToScore` is provably inert on any cluster you can build here

!!! abstract "At a glance"
    **You will learn:** the scheduler's headline scalability knob does nothing at all below a node count no lab topology reaches. You can prove that from `numFeasibleNodesToFind` before touching the cluster, then set the knob to its most extreme value and watch placement not change. The finding is the arithmetic, not the demo.

    **You will build:** the real scheduler's first config file, and a table mapping each flag you removed to the config field it became.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) is up. You have [the annotated cycle](12-one-pod-through-schedule-one.md), which is where "how many nodes get filtered" sits in the sequence.

    **Keep it running:** the `--config` plumbing stays in place for [lab 31](31-a-profile-not-a-binary.md).

## Why this matters

This is objective 5's falsifiable half, and the phase's footprint flag. [The module](../../phases/05-scheduler.md#m5-3) wants this knob measured on a full topology, and it can't be: the arithmetic below proves it. The configuration surgery you do here is the more useful half, because [lab 31](31-a-profile-not-a-binary.md) builds on it. [The next lab](17-a-hundred-nodes-that-do-not-exist.md) is where the knob is finally made to move.

## Steps

### 1. Derive it first

Find the function that decides how many nodes to bother with:

```sh
grep -n 'func (sched \*Scheduler) numFeasibleNodesToFind\|percentageOfNodesToScore\|minFeasibleNodes' pkg/scheduler/schedule_one.go
sed -n '/func (sched \*Scheduler) numFeasibleNodesToFind/,/^}/p' pkg/scheduler/schedule_one.go
```

Write down three things: the early-return condition, the constant that floors the result, and the adaptive expression used when the percentage is left at its default. Then substitute your own node count into all three by hand.

:white_check_mark: **Expect:**

- Early return: if there are fewer than `minFeasibleNodesToFind` (100) nodes, return all of them.
- Floor: the result is never below 100 nodes.
- Adaptive default (percentage `0`): `50 - numAllNodes/125` percent.
- For two nodes: `2 < 100`, so the function returns 2 before the percentage is ever read.

### 2. Find the second floor

The adaptive percentage has its own minimum:

```sh
grep -rn 'minFeasibleNodesPercentageToFind\|minFeasibleNodesToFind' pkg/scheduler/
```

:white_check_mark: **Expect:** `minFeasibleNodesPercentageToFind = 5`, applied in the adaptive branch, so the default never drops below 5%. Both constants are defined at the top of `schedule_one.go`.

### 3. Move the knob into a config file

`percentageOfNodesToScore` is a `KubeSchedulerConfiguration` field with no command-line flag, so this is where you first configure the real scheduler by file. On `.130`:

```sh
ssh zain@10.10.10.130
sudo cp /etc/kubernetes/manifests/kube-scheduler.yaml /root/kube-scheduler.yaml.bak
sudo tee /etc/kubernetes/sched-config.yaml >/dev/null <<'EOF'
apiVersion: kubescheduler.config.k8s.io/v1
kind: KubeSchedulerConfiguration
clientConnection:
  kubeconfig: /etc/kubernetes/scheduler.conf
leaderElection:
  leaderElect: true
percentageOfNodesToScore: 1
EOF
```

Then edit the static pod manifest:

1. Add `- --config=/etc/kubernetes/sched-config.yaml`.
2. **Remove** the flags whose settings you just moved into the file.
3. Mount the file into the container, next to the existing mount for `scheduler.conf`.

Before you save, write down each flag you removed and the config field it became. You'll need that mapping again in [lab 31](31-a-profile-not-a-binary.md).

:white_check_mark: **Expect:** two flags go: `--kubeconfig` (now `clientConnection.kubeconfig`) and `--leader-elect` (now `leaderElection.leaderElect`). `--bind-address`, `--authentication-kubeconfig` and `--authorization-kubeconfig` stay; they're serving and auth flags with no config field.

### 4. Confirm it took

This is the step people skip and then debug for an hour:

```sh
kubectl -n kube-system get pod -l component=kube-scheduler -o yaml | grep -A6 'command:'
kubectl -n kube-system logs -l component=kube-scheduler --tail=20
```

:white_check_mark: **Expect:** `--config=/etc/kubernetes/sched-config.yaml` in the command, and a clean start in the logs with no config error.

:warning: **If the scheduler pod doesn't come back,** the mount is usually missing or the path in `--config` doesn't match it. Check with `sudo crictl ps -a --name kube-scheduler` on `.130`, then read that container's logs.

### 5. Look for a difference

Schedule twenty pods and record the placement. Then set `percentageOfNodesToScore: 100`, wait for the restart, delete and re-create the pods, and record placement again.

:white_check_mark: **Expect:** identical distributions. Note whether the scheduler logged anything at all about the knob.

**Why:** the early return from step 1. Below 100 nodes, the function returns the total node count whatever the percentage. **The knob isn't just ineffective at two nodes; it's unreachable.** It first has any effect above 100 nodes, and the adaptive default stays gentle well past that.

## Takeaway

> Below 100 nodes, `percentageOfNodesToScore` is never read. On any cluster you can build here, the measurement is a negative result you can predict from five lines of code.

## Write down

- [ ] The three parts of the formula, with `file:line`, and your substitution for two nodes.
- [ ] The flag-to-config mapping table.
- [ ] One sentence stating the cluster size at which the knob first bites.

## Clean up

Leave the `--config` plumbing in place; [lab 31](31-a-profile-not-a-binary.md) extends this same file. `/root/kube-scheduler.yaml.bak` is your way back to a flags-only scheduler if the profile work goes wrong.

Set `percentageOfNodesToScore` back to `0` (the adaptive default) in `/etc/kubernetes/sched-config.yaml`, so nothing downstream is measured against a hand-set value. Then:

```sh
kubectl -n sched-lab delete deployment --all
```

The topology stays.

??? info "Resource notes: the lab that doesn't fit, flagged rather than softened"
    [The module](../../phases/05-scheduler.md#m5-3) wants this knob measured on a full topology. It can't be: [`workhorse` is three nodes](../../strands/lab-topologies.md#workhorse), the floor is 100, and no arrangement of [the 9.5GB ceiling](../../strands/lab-topologies.md#ceiling) reaches it. A hundred VMs isn't a rounding error away; it's a different building.

    **The smallest change isn't a bigger cluster, it's fake nodes**, and upstream already ships them. The scheduler's own performance harness creates node objects in an integration environment, with no kubelet and no VM behind any of them. That's [lab 17](17-a-hundred-nodes-that-do-not-exist.md). It costs one `forge` and no topology, and it's the only place in this phase where the knob changes anything.

    Two alternatives were rejected: `kwok` (new tooling for one measurement, which nothing else in the curriculum uses), and asserting upstream's benchmark numbers (reading a table, not running a lab).
