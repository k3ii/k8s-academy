<a id="forge-back-down-and-workhorse-up"></a>
# The revert: 2560MB back to 1536MB, and the third node it pays for

!!! abstract "At a glance"
    **You will build:** the ceiling arithmetic, written out **before** anything is provisioned. It shows that [`workhorse` at 7.0GB](../../strands/lab-topologies.md#workhorse) plus `forge` at 1536MB fits with margin, and that the same sum with `forge` at 2560MB leaves none. Then the revert, the teardown, the disk reclamation and the provision, in that order.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair) goes and [`workhorse`](../../strands/lab-topologies.md#workhorse) comes up. This is the phase's split point, and [the strand explains why it exists](../../strands/build-mechanics.md#p5-split). You're undoing [the resize](07-fifteen-thirty-six-will-not-link-a-scheduler.md). [The pushed images](32-the-lease-changes-hands.md) are the only thing that survives this lab.

    **Keep it running:** `workhorse`. The rest of the phase runs on it.

## Why this matters

From here to the end of the phase, nothing compiles. The registry images are all you have, so you check them before the cluster that built them is gone. The revert is also the tightest memory configuration in the phase, so you do the arithmetic before touching anything, and you verify the resize from inside the guest.

## Steps

### 1. Do the arithmetic first, on paper

Three sums, against [the ceiling](../../strands/lab-topologies.md#ceiling):

| Configuration | Total | Margin |
|---|---|---|
| `workhorse` + `forge` at 2560MB | | |
| `workhorse` + `forge` at 1536MB | | |
| `workhorse` alone | | |

Fill them in. The first row explains why this lab isn't optional. Write its margin down as a number.

:white_check_mark: **Expect:** 9.5GB with **0** margin, 8.5GB with 1.0GB, and 7.0GB with 2.5GB.

**Why:** the first row sits exactly on the ceiling. Zero margin isn't a configuration to run a cluster and a registry in.

### 2. Confirm the images are where you think they are

This is the last moment when rebuilding is possible:

```sh
curl -s http://forge.lab:5000/v2/_catalog
curl -s http://forge.lab:5000/v2/academy/concentrate-scheduler/tags/list
curl -s http://forge.lab:5000/v2/academy/toy-scheduler/tags/list
```

:white_check_mark: **Expect:** both repositories in the catalog, each with its tag.

:warning: **If either is missing**, go back to [lab 28](28-the-out-of-tree-plugin.md) now. **Nothing in module 5.6 can compile a scheduler.** Discovering a missing tag after `pair` is destroyed costs a full round trip through this lab.

### 3. Reclaim disk on `forge` while it's still the machine that has it

Two k/k-scale module graphs and a build cache have built up since [lab 7](07-fifteen-thirty-six-will-not-link-a-scheduler.md). Compare against the baseline you recorded there:

```sh
ssh zain@10.10.10.125 'df -h /; du -sh ~/go/pkg/mod ~/.cache/go-build /var/lib/docker'
ssh zain@10.10.10.125 'go clean -modcache && go clean -cache && docker system prune -af --volumes'
ssh zain@10.10.10.125 'df -h /'
curl -s http://forge.lab:5000/v2/_catalog
```

:white_check_mark: **Expect:** several gigabytes reclaimed, and the catalog still lists both images.

**Why:** [disk is this phase's binding constraint, not RAM](../../strands/build-mechanics.md#p5-split). `docker system prune` doesn't touch a running registry's volume, but check that the catalog still answers rather than assuming it.

### 4. Destroy `pair`

Use [the standard teardown](../../strands/lab-topologies.md#teardown). Confirm it's gone before touching memory.

:white_check_mark: **Expect:** no `pair` guests left on the host.

**Why:** a stopped-but-present guest still holds its allocation.

### 5. Revert `forge`

It's the same operation as [lab 7](07-fifteen-thirty-six-will-not-link-a-scheduler.md), with the numbers swapped:

```sh
ssh hopper
qm shutdown <forge-vmid> && sleep 20 && qm status <forge-vmid>
qm set <forge-vmid> --memory 1536
qm start <forge-vmid>
```

Then verify from inside:

```sh
ssh zain@10.10.10.125 'free -m'
```

:white_check_mark: **Expect:** a `total` of roughly 1.4–1.5GB, not 2.4GB.

**Why:** a `qm set` that silently didn't apply is the failure this whole lab exists to prevent.

### 6. Provision `workhorse`

Use [the standard provision](../../strands/lab-topologies.md#provision), then confirm the node count and the shape:

```sh
kubectl get nodes -o custom-columns=NAME:.metadata.name,CPU:.status.allocatable.cpu,MEM:.status.allocatable.memory,TAINTS:.spec.taints
```

:white_check_mark: **Expect:**

- Three nodes. The two workers have **1 CPU each**.
- The control-plane node is tainted, and stays that way.

**Why:** one core per worker is the whole reason module 5.6 works. A pod requesting a few hundred millicores is a real fraction of a node, so scarcity is genuine and preemption has real victims. Don't untaint the control plane to make a drill easier. A two-worker spread is what [5.C3](36-5c3-a-spread-nobody-can-satisfy.md) is built on.

### 7. Confirm the cluster can pull from the registry

The nodes are new, and nothing has told them where `forge.lab` is. Pull each image once:

```sh
for img in toy-scheduler concentrate-scheduler; do
  kubectl run pull-$img --image=forge.lab:5000/academy/$img:v1 --restart=Never
done
sleep 30
kubectl get events --field-selector reason=Pulled -o custom-columns=POD:.involvedObject.name,MSG:.message
```

:white_check_mark: **Expect:** a `Pulled` event for each pod. What the container does afterwards doesn't matter: with no config and no in-cluster permissions it may exit or crash.

**Why:** the images are built `FROM scratch` (see [the base image](../../strands/build-mechanics.md#base-image)), so there's no shell or `sleep` to run a test command with. The pull is the test.

:warning: **If the pull fails**, fix it now with [the registry conventions](../../strands/build-mechanics.md#registry), not in the middle of a drill.

## Takeaway

> The build half leaves through the registry. Check the images, reclaim the disk, shrink `forge`, then provision. In that order.

## Write down

- [ ] The completed table.
- [ ] The reclaimed disk figure.
- [ ] A one-line confirmation that both images pull on the new cluster.

## Clean up

```sh
kubectl delete pod pull-toy-scheduler pull-concentrate-scheduler
```

**The topology stays.** [The rest of the phase](34-placement-that-differs-measurably.md) runs here, and it's destroyed at [the capstone](37-the-capstone-narrative.md).

??? info "Resource notes"
    **This lab *is* the footprint work.** After it, `workhorse` at 7.0GB plus `forge` at 1536MB is **8.5GB against the 9.5GB ceiling, 1.0GB of margin**. That's the tightest configuration in the phase, and the reason nothing compiles from here to the end. If a later lab needs a rebuild, the honest sequence is: destroy `workhorse`, resize `forge` up, build, push, resize down, re-provision. That's fifteen minutes, which is why [lab 28](28-the-out-of-tree-plugin.md) asked you to put every argument you might want into the image the first time.
