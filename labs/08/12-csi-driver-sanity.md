<a id="csi-driver-sanity"></a>
# A CSI driver that passes `csi-sanity`, with no Kubernetes anywhere

!!! abstract "At a glance"
    **You will build:** `build/08-csi-driver/`, a Go binary serving the three CSI gRPC services over a UNIX socket and passing `csi-sanity` clean. **This is [stage 1](../../strands/build-mechanics.md#two-stages), and it is the only fully objective gate in this curriculum outside the three exams.**

    **Before you start:** no cluster. This runs entirely on [`forge`](../../strands/lab-topologies.md#build-guest), and nothing needs to be up. If `pair` is still running from the module labs, leave it: this exercise doesn't touch it, and the two [fit inside the ceiling together](../../strands/lab-topologies.md#ceiling). Have your answer to [module 8.1's reading question](../../phases/08-storage.md#m8-1) ready: which calls the spec requires to be idempotent, and where it says so. `csi-sanity` finds every idempotency bug you leave; the reading is how you avoid writing them.

## Why this matters

A CSI driver is a gRPC server with a written contract. `csi-sanity` is that contract as a test suite, run by somebody else's code against your socket. Passing it before any Kubernetes is involved means that in [stage 2](13-csi-driver-in-cluster.md), every failure is about deployment, sidecars or mounts, not about the RPCs.

## Build

```
build/08-csi-driver/
  cmd/toy-csi/main.go        flags: --endpoint, --node-id; signal handling; grpc.Serve
  internal/identity/         GetPluginInfo, GetPluginCapabilities, Probe
  internal/controller/       CreateVolume, DeleteVolume, ControllerGetCapabilities
  internal/node/             NodeStageVolume, NodeUnstageVolume, NodePublishVolume,
                             NodeUnpublishVolume, NodeGetCapabilities, NodeGetInfo
  internal/store/            the backing store, and nothing clever
```

Each `internal/` package satisfies exactly one generated interface from `github.com/container-storage-interface/spec/lib/go/csi`: `IdentityServer`, `ControllerServer` or `NodeServer`. `main.go` registers all three on one server. Splitting them into separate binaries is a later problem, not this one.

Constraints that are the actual lesson:

- **The backing store is directories on the host.** Deliberately trivial; the subject is the contract and the lifecycle, not a filesystem. `NodePublishVolume` bind-mounts the volume's directory onto the target path.
- **Every call named above is idempotent.** `csi-sanity` repeats them. Its idempotency test makes `NodeStageVolume` and `NodePublishVolume` **ten** times in a row on the same volume, and other tests repeat `CreateVolume` and `DeleteVolume` and expect the same answer.
- **Volume identity is yours to invent** and must survive a restart, because `csi-sanity` restarts nothing but Kubernetes will.
- **Return the right gRPC codes.** A repeated `CreateVolume` with the same name and compatible parameters returns `OK` and the same volume. With the same name and *incompatible* parameters (a different capacity, say) it returns `ALREADY_EXISTS`. That is a specific requirement in the spec, not a judgement call.

**Scope discipline:** no snapshots, no expansion, no topology in your driver. You read about those in [expansion](09-expansion-two-phase.md) and [snapshots](10-snapshot-and-restore.md); you don't implement them. A driver that grows features is a month you didn't budget.

Read `kubernetes-csi/csi-driver-host-path` and `external-provisioner`'s `doc/design.md` for shape, not for code to copy.

## Gate

`csi-sanity` from `kubernetes-csi/csi-test`. It passes or it does not.

## Steps

### 1. Install `csi-sanity` on `forge`

```sh
ssh hopper
ssh forge
go install github.com/kubernetes-csi/csi-test/v5/cmd/csi-sanity@v5.7.0
ls -l $(go env GOPATH)/bin/csi-sanity
```

:white_check_mark: **Expect:** a `csi-sanity` binary in `$(go env GOPATH)/bin`.

### 2. Build the driver and start it as root

Build first, then run the binary; `go run … &` races the test against the compile. The driver runs as root because `NodePublishVolume` makes bind mounts.

```sh
cd ~/src/k8s-academy/build/08-csi-driver
go build -o toy-csi ./cmd/toy-csi
sudo -v
sudo ./toy-csi --endpoint=unix:///tmp/csi.sock --node-id=forge &
sleep 1; sudo ls -l /tmp/csi.sock
```

:white_check_mark: **Expect:** the driver logs that it is serving, and `/tmp/csi.sock` is a socket (`srwx…`).

:warning: **If it fails with `address already in use`,** a socket from an earlier run is still there. Your driver should remove a stale socket before it listens.

### 3. Run `csi-sanity`

The socket belongs to root, so `csi-sanity` runs as root too. It creates and removes its own target and staging directories.

```sh
sudo $(go env GOPATH)/bin/csi-sanity \
  --csi.endpoint=/tmp/csi.sock \
  --csi.mountdir=/tmp/csi-mount \
  --csi.stagingdir=/tmp/csi-staging \
  2>&1 | tee csi-sanity.txt
tail -5 csi-sanity.txt
```

:white_check_mark: **Expect:** the summary line shows `0 Failed`, and the run ends `SUCCESS!`. Tests for capabilities you don't advertise (snapshots, expansion, `ControllerPublishVolume`) are counted as **Skipped**, not failed.

:warning: **If a test fails,** rerun only it with `--ginkgo.focus='<part of the test name>' --ginkgo.v`, fix the driver, rebuild, restart it, and run the whole suite again.

### 4. Commit the output

```sh
git add csi-sanity.txt cmd internal go.mod go.sum
git commit -m "08-csi-driver: csi-sanity clean"
```

:white_check_mark: **Expect:** a commit whose `csi-sanity.txt` shows the clean run. That file is the gate's evidence.

## Takeaway

> The CSI contract is testable without Kubernetes. If `csi-sanity` passes, the RPCs are right, and stage 2 is about deployment only.

## Write down

- [ ] The calls the spec requires to be idempotent, and the one that surprised you most when `csi-sanity` repeated it.
- [ ] How your driver keeps volume identity across a restart.
- [ ] The final `csi-sanity` summary line.

## Clean up

Stop the driver and remove its socket:

```sh
sudo pkill -f './toy-csi --endpoint'
sudo rm -f /tmp/csi.sock
```

`forge` [is never torn down](../../strands/lab-topologies.md#build-guest); its module cache is the reason.
