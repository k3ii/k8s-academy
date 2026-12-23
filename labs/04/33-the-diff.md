<a id="the-diff"></a>
# The diff: every generated file against the line you wrote by hand

!!! abstract "At a glance"
    **You will build:** [the capstone's second artifact](../../phases/04-controllers.md#capstone), and the one lab this phase can't drop. It's a written mapping of **every file `kubebuilder` scaffolded** to its hand-written equivalent in artifact 1, with a verdict on each. You also ship artifact 2's stage 2, because half the scaffold is deployment machinery and you can't map what you haven't run.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [artifact 1 complete through its stage 2](19-stage-2-and-the-role-you-write-yourself.md) and still scaled to zero, [artifact 2 running](31-scaffold-the-same-operator.md), and [the kill comparison from lab 32](32-the-same-kill-a-different-graceful.md), which already mapped three runtime pieces.

    **Keep it running:** the deployed artifact 2, both trees and both images are needed for [the capstone write-up](34-the-capstone-writeup.md).

## Why this matters

"What does `kubebuilder` do?" usually gets answered with a feature list. A file-by-file table gives a better answer, because you already wrote most of those files yourself. This is [gate condition 2](../../phases/04-controllers.md#gate): every generated file gets a named hand-written equivalent. If any of it still reads as magic, the hand-wiring didn't land.

## Steps

### 1. Ship artifact 2

Artifact 1's two-stage progression, compressed into `make` targets. Stop `make run` on `forge` first: the deployed copy and the `make run` copy would otherwise fight, since `make run` doesn't take part in leader election.

```sh
cd ~/k8s-academy/build/04-operator-kubebuilder
make docker-build docker-push IMG=forge.lab:5000/academy/operator-kubebuilder:v1
make deploy IMG=forge.lab:5000/academy/operator-kubebuilder:v1
kubectl -n 04-operator-kubebuilder-system get all
```

:white_check_mark: **Expect:** a `04-operator-kubebuilder-controller-manager` Deployment with one ready pod. Its log shows the manager acquiring its lease and starting the `ensemble` controller.

Then read `Dockerfile` and `config/manager/manager.yaml`, and note two departures from the strand's conventions:

- The base image is `gcr.io/distroless/static:nonroot`, not [`scratch`](../../strands/build-mechanics.md#base-image).
- The namespace and the ServiceAccount are named for you, not [written by you](../../strands/build-mechanics.md#identity).

:white_check_mark: **Expect:** a verdict on each: is it a better default than the one you chose?

### 2. Produce the file list mechanically

Generate the list, so nothing is skipped for being boring. Include files you haven't committed yet:

```sh
cd ~/k8s-academy/build/04-operator-kubebuilder
git ls-files --cached --others --exclude-standard | grep -v '^\.' | sort > /tmp/scaffold.txt ; wc -l /tmp/scaffold.txt
```

:white_check_mark: **Expect:** roughly forty files. Fewer than ten of them are the operator.

**Why:** that ratio is the first finding. It's the honest answer to "what does `kubebuilder` do": mostly not the controller.

### 3. Diff the two RBAC answers

This is the most informative comparison in the lab:

```sh
diff <(yq '.rules' config/rbac/role.yaml) <(yq '.rules' ~/k8s-academy/build/04-operator-clientgo/deploy/clusterrole.yaml)
grep -rn 'kubebuilder:rbac' internal/controller/
```

:white_check_mark: **Expect:** your hand-grown role is *tighter*. The scaffold's default markers on `ensembles` grant verbs your operator never uses.

**Why:** `config/rbac/role.yaml` is generated from `+kubebuilder:rbac` markers **you write**, so it's exactly as least-privilege as you make it. A marker is written from intent. The role you [grew one 403 at a time](19-stage-2-and-the-role-you-write-yourself.md) was written from evidence.

### 4. Write the table

One row per file in `/tmp/scaffold.txt`, with four columns:

| Generated file | Hand-written equivalent | What it does that you did by hand | Verdict |
|---|---|---|---|

Every row gets one of three verdicts:

- **replaces:** you wrote this, and it does it better or the same.
- **adds:** you didn't do this at all.
- **differs:** you did it deliberately differently, and you can say why.

Files with no equivalent still get a row. `PROJECT`, `hack/boilerplate.go.txt` and `test/e2e/` are `adds`. Saying so out loud is more useful than leaving them off.

:white_check_mark: **Expect:** a verdict on every row, and these rows coming out clearly:

- `api/v1alpha1/zz_generated.deepcopy.go`: **replaces** the deepcopy file [`deepcopy-gen` wrote in lab 14](14-generate-the-clientset.md). Same output, different generator, run from the `Makefile` instead of `kube_codegen.sh`. Note what has no row at all: the clientset, listers and informers. `controller-runtime`'s generic client and cache stand in for them.
- `config/crd/bases/…yaml`: **replaces** the CRD you wrote by hand, generated from markers. [Lab 31](31-scaffold-the-same-operator.md) already diffed the two schemas.
- `internal/controller/ensemble_controller.go`: **replaces** your `pkg/controller/{controller,sync}.go`, but only the sync half. There's no scaffolded queue wiring or `WaitForCacheSync`, because the manager holds them. That's a `replaces` that moved code rather than removing it.
- `cmd/main.go`: **replaces** your `cmd/operator/main.go`. The leader election you [added by hand](28-two-replicas-one-lease.md) is a `--leader-elect` flag that was always there, passed by `config/manager/manager.yaml`. `LeaderElectionReleaseOnCancel` is there too, but commented out.
- `config/rbac/role.yaml`: a **differs** where you win, from step 3.
- Health probes, the metrics endpoint, the metrics `Service`, the `ServiceMonitor` and the `NetworkPolicy`: **adds**. You'd have needed every one of them in production, and you didn't build them.

### 5. Answer the four questions the table exists for

In prose:

- Which generated file replaces the most hand-written lines?
- Which `adds` row would you eventually have needed anyway?
- Which `adds` row is scaffolding you'd delete on day one?
- Is there a `differs` row where your hand-written version is better, and what does that say about the default?

:white_check_mark: **Expect:** four answers, each pointing at rows in the table.

## Takeaway

> `kubebuilder` didn't replace the loop. It replaced the wiring around the loop, the generators you were already running, and the operational furniture you hadn't got to.

The loop itself (the enqueue, the re-read, the level-triggered write) is the part you wrote by hand in both, and it's the part that was the same in both.

## Write down

- [ ] The table.
- [ ] The four answers.
- [ ] The two `Dockerfile` and manifest departures, with your verdict on each.
- [ ] The RBAC diff.

## Clean up

Nothing yet. Both trees, both images and the deployed artifact 2 are needed for [the write-up](34-the-capstone-writeup.md), the last lab. **The topology stays**, for one more lab.

??? info "Resource notes"
    Artifact 2's stage 2 puts a second small operator Deployment on the cluster. Artifact 1 is still scaled to zero. To switch back to artifact 1, scale artifact 2 down first, [not because of memory but because they fight](30-4c3-two-replicas-no-leader-election.md).
