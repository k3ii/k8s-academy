<a id="a-hundred-nodes-that-do-not-exist"></a>
# Above the floor at last: the knob measured against nodes with no machines under them

!!! abstract "At a glance"
    **You will build:** two runs of upstream's own scheduler performance harness over the same synthetic cluster, one at the adaptive default and one at a low `percentageOfNodesToScore`, with the throughput difference recorded. Also the node count at which your `forge` refuses to run the harness at all. That's a measurement of the lab, not of Kubernetes, and worth having.

    **Before you start:** you've done [the arithmetic](16-the-knob-that-cannot-move-here.md), which proved the knob is unreachable on hardware you can build. This reaches it on hardware nobody built. **No topology, and that's load-bearing:** [`pair` must be down or idle](../../strands/lab-topologies.md#pair). The harness starts an API server, an etcd and a scheduler inside one test process on [`forge`](../../strands/lab-topologies.md#build-guest), and that process is the largest thing this phase runs outside a link.

## Why this matters

[The module](../../phases/05-scheduler.md#m5-3) wants `percentageOfNodesToScore` measured, and [lab 16](16-the-knob-that-cannot-move-here.md) showed it can't be on real nodes. Upstream's harness creates node objects with no kubelet and no VM behind them, so you can go above the 100-node floor for the cost of one `forge`.

## Setup

```sh
ssh zain@10.10.10.125
cd ~/src/kubernetes
./hack/install-etcd.sh
export PATH=$PWD/third_party/etcd:$PATH
etcd --version
ls test/integration/scheduler_perf/
df -h /
```

:white_check_mark: **Expect:** an etcd version, and a directory listing with one subdirectory per topic (`misc`, `affinity`, `dra`, `event_handling`, `topology_spreading`, `volumes`) plus the shared Go files and `README.md`.

Read [`scheduler_benchmarking.md`](../../strands/source-reading.md#area-3-scheduler) first, and the harness's own `README.md`. They explain what the harness measures and what the workload files mean, which the `-bench` names won't.

## Steps

### 1. List the workloads before running one

They're declared in YAML, not Go, which is what makes this harness usable as a lab instrument. In 1.35 each topic has its own `performance-config.yaml`. The basic workload is in `misc`:

```sh
grep -n 'name:\|initNodes:\|initPods:\|measurePods:\|labels:' \
  test/integration/scheduler_perf/misc/performance-config.yaml | head -40
```

Pick the smallest workload whose node count is above the floor you derived. Write down its name, node count and pod count.

:white_check_mark: **Expect:** `SchedulingBasic` with workloads `5Nodes` (labelled `integration-test, short`), then `500Nodes`: 500 nodes, 500 initial pods, 1000 measured pods, and no labels.

**Why the labels matter:** the harness only runs workloads whose labels match `-perf-scheduling-label-filter`, which defaults to `performance`. `500Nodes` has none, so step 2 passes an empty filter.

### 2. Find your ceiling

Run it once with a memory watch beside it, and record the peak. Plain `go test` won't start etcd for you; `make test-integration` does:

```sh
# session 2
while :; do free -m | awk '/Mem:/{print strftime("%T"), $3}'; sleep 2; done
```

```sh
# session 1
make test-integration WHAT=./test/integration/scheduler_perf/misc \
  KUBE_TIMEOUT=-timeout=1h SHORT=-short=false ARTIFACTS=/tmp FULL_LOG=y \
  KUBE_CACHE_MUTATION_DETECTOR=false ETCD_LOGLEVEL=warn KUBE_TEST_VMODULE="''" \
  KUBE_TEST_ARGS='-run=^$ -benchtime=1ns -bench=BenchmarkPerfScheduling/SchedulingBasic/500Nodes -perf-scheduling-label-filter=' \
  2>&1 | tee /tmp/perf-default.log
```

:white_check_mark: **Expect:** either a completed benchmark, or the process killed by the OOM killer.

:warning: **If it's killed,** halve `initNodes` (keep it above 100) in `misc/performance-config.yaml` and try again. **The largest workload that completes is a number to write down**, not a failure. It's the honest boundary of what this lab can measure, and every conclusion below is scoped to it.

### 3. Read the output

```sh
grep -n 'SchedulingThroughput\|ok \|FAIL' /tmp/perf-default.log | head
```

:white_check_mark: **Expect:** `SchedulingThroughput` figures (`Average` and percentiles) in pods per second, and the wall time of the run.

### 4. Change the knob

The workload runs with the default scheduler config unless the test case names a file with `schedulerConfigPath:`, relative to the topic directory. Write one and point `SchedulingBasic` at it:

```sh
cat > test/integration/scheduler_perf/misc/knob-config.yaml <<'EOF'
apiVersion: kubescheduler.config.k8s.io/v1
kind: KubeSchedulerConfiguration
percentageOfNodesToScore: 10
EOF
sed -i 's|^- name: SchedulingBasic$|&\n  schedulerConfigPath: knob-config.yaml|' \
  test/integration/scheduler_perf/misc/performance-config.yaml
grep -n -A2 'name: SchedulingBasic' test/integration/scheduler_perf/misc/performance-config.yaml
```

:white_check_mark: **Expect:** `schedulerConfigPath: knob-config.yaml` on the line after `- name: SchedulingBasic`.

**Why 10% still means 100 nodes:** at 500 nodes the adaptive default is `50 - 500/125 = 46%`, about 230 nodes. A 10% setting gives 50, which [the floor](16-the-knob-that-cannot-move-here.md) raises to 100.

### 5. Re-run, identically

Run the step 2 command again, teeing to `/tmp/perf-knob.log`, and compare the two throughput figures.

:white_check_mark: **Expect:** a measurable but unspectacular difference at a few hundred nodes.

**Why:** that's the correct result, and it's why the default is adaptive rather than fixed. The knob is a trade you only want to make when the node count is large enough that the filtering cost dominates, and a few hundred is barely there.

### 6. Answer the module's question

With the numbers in hand: at your workload's node count, how much work does the knob save, and what does it cost? The cost isn't in the throughput figure. It's in the *quality* of the placement, and the harness doesn't measure that. Say so explicitly.

:white_check_mark: **Expect:** an answer that names the saving in pods per second, and states that placement quality is unmeasured.

**Why:** scoring fewer nodes means the best node may not be among the candidates, and nothing in this run would notice. That's exactly the trade [module 5.6](34-placement-that-differs-measurably.md) makes visible on three real nodes, where the knob is once again inert and the *scoring* is what changes.

## Takeaway

> Synthetic nodes get you above the floor, and the knob buys a modest throughput gain at a few hundred nodes. Its price, placement quality, is invisible to the harness.

## Write down

- [ ] The workload name, with node and pod counts.
- [ ] The two throughput figures and the wall time.
- [ ] The peak memory from step 2, and the largest workload that completed.
- [ ] One sentence on what this measurement can't see.

## Clean up

```sh
git -C ~/src/kubernetes checkout -- test/integration/scheduler_perf/misc/performance-config.yaml
rm -f ~/src/kubernetes/test/integration/scheduler_perf/misc/knob-config.yaml
git -C ~/src/kubernetes status --short test/integration/scheduler_perf/
rm -rf /tmp/etcd* /tmp/perf-*.log
go clean -testcache
df -h /
```

Confirm `git status` prints nothing: a modified upstream file will confuse every citation you make for the rest of the phase. **No topology to release.** `pair` comes back up (or wakes up) for [module 5.4](18-find-the-queue-yourself.md).

??? info "Resource notes"
    `forge` at 2560MB, running an API server, an etcd and a scheduler in one process, with `pair` down or idle. If `pair` is up, the total is 7.5GB and the harness has the 2560MB guest to itself. That's the configuration this lab assumes, and it's why step 2 exists rather than a promised workload size.

    Expect the harness to be **memory-bound on `forge` well before it's interesting**. That may be the sharpest thing this lab teaches: an in-process control plane plus a few hundred synthetic nodes is a bigger machine than a real two-node cluster. State the node count where it died.

    Disk matters too. The integration run writes an etcd data directory and log under `/tmp`; check `df -h /` before and after.
