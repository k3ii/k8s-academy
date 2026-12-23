<a id="hand-start-an-apiserver"></a>
# An apiserver you built, started from flags, with nothing around it

!!! abstract "At a glance"
    **You will build:** a single-member etcd plus a `kube-apiserver` you compiled yourself, running on [`forge`](../../strands/lab-topologies.md#build-guest), with `kubectl` connected to it. There's no scheduler, controller-manager, kubelet or node.

    **You will learn:** an apiserver is a store with a schema and a policy engine in front of it. It doesn't need a cluster.

    **Before you start:** you need the Kubernetes clone from [lab 2](02-every-flag-located-in-source.md). No topology is used. Only `forge` runs.

    **Keep it running:** labs 6 to 16 use this apiserver.

## Why this matters

In [lab 2](02-every-flag-located-in-source.md) you found where each flag is read in the source. Now you pass those same flags to a binary whose source you have open. When the apiserver does something surprising in the next eleven labs, you can open the code behind it. Running it with nothing around it also shows how much of "Kubernetes" is just the apiserver. You'll find it's less than most people expect.

## Setup

### 0. Give `forge` more memory

The build below needs more than `forge`'s default 1536MB. Raise it once and leave it raised for the rest of Phase 3:

```sh
ssh hopper
qm set 125 --memory 2560 && qm reboot 125
```

:white_check_mark: **Expect:** after the reboot, `free -m` on `forge` shows about 2.5GB total.

??? info "Why 2560MB, and why it's safe"
    A `kube-scheduler` link [was measured](../../strands/build-mechanics.md#measurements) at 1535 MiB. `kube-apiserver` is bigger, and `-N -l` makes it bigger still. Later in the phase, `pair` (5.0GB) plus `forge` (2.5GB) comes to 7.5GB, which leaves 2.0GB of headroom under the [9.5GB ceiling](../../strands/lab-topologies.md#ceiling). [Lab 45](45-the-capstone-trace.md) puts the memory back to the default.

    Disk can also get tight. After the build, check `du -sh ~/src/* $(go env GOCACHE)`. If you need space, run `docker system prune` before `go clean -cache`.

### 1. Start etcd on loopback

Run a single member. In this lab etcd is only somewhere to store data. You studied it properly in Phase 2.

```sh
V=$(git ls-remote --tags https://github.com/etcd-io/etcd 'v3.6.*' | grep -v '\^{}' | sed 's|.*tags/||' | sort -V | tail -1)   # newest 3.6, as in Phase 2
cd ~ && curl -LO https://github.com/etcd-io/etcd/releases/download/$V/etcd-$V-linux-amd64.tar.gz
tar xzf etcd-$V-linux-amd64.tar.gz
sudo install -m0755 etcd-$V-linux-amd64/etcd etcd-$V-linux-amd64/etcdctl /usr/local/bin/
mkdir -p ~/apiserver
etcd --data-dir $HOME/apiserver/etcd-data --listen-client-urls http://127.0.0.1:2379 \
     --advertise-client-urls http://127.0.0.1:2379 >/tmp/etcd.log 2>&1 &
```

:white_check_mark: **Expect:** `etcdctl endpoint health` prints `127.0.0.1:2379 is healthy`.

**Why:** the data directory is in your home directory, not `/tmp`. Debian 13's `/tmp` is a tmpfs, and the state you build in labs 5–16 should survive a reboot of `forge`.

### 2. Install a separate `kubectl`

Use a released `kubectl` so that a broken build can't break your client too:

```sh
curl -LO "https://dl.k8s.io/release/$(curl -Ls https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl"
sudo install -m0755 kubectl /usr/local/bin/
```

:white_check_mark: **Expect:** `kubectl version --client` prints a released version, not a `-dirty` or `+` build from your checkout.

## Steps

### 1. Build the apiserver

Optimisation and inlining are off, so a debugger can step through it later:

```sh
cd ~/src/kubernetes
GOGC=50 go build -gcflags=all="-N -l" -o ~/kube-apiserver ./cmd/kube-apiserver
```

:white_check_mark: **Expect:** after several minutes, `~/kube-apiserver` exists and `~/kube-apiserver --version` prints the version of your checkout.

:warning: **If the build is killed**, `forge` ran out of memory. Check that step 0 raised it to 2560MB.

### 2. Create two credentials

The apiserver needs a keypair to sign ServiceAccount tokens. It also needs a token file that defines two users:

```sh
mkdir -p ~/apiserver && cd ~/apiserver
openssl genrsa -out sa.key 2048
openssl rsa -in sa.key -pubout -out sa.pub
cat > tokens.csv <<'CSV'
s3cr3t-admin,admin,1001,"system:masters"
s3cr3t-nobody,nobody,1002
CSV
```

:white_check_mark: **Expect:** `sa.key`, `sa.pub` and `tokens.csv` in `~/apiserver`.

!!! note
    `--token-auth-file` is for development only. Real clusters don't use it. It's used here because it gives you two users in two lines. The `nobody` user has no permissions on purpose, and [lab 7](07-rejected-at-authorization-not-admission.md) uses it.

### 3. Start the apiserver with the smallest set of flags that works

```sh
~/kube-apiserver \
  --etcd-servers=http://127.0.0.1:2379 \
  --service-account-key-file=$HOME/apiserver/sa.pub \
  --service-account-signing-key-file=$HOME/apiserver/sa.key \
  --service-account-issuer=https://kubernetes.default.svc.cluster.local \
  --token-auth-file=$HOME/apiserver/tokens.csv \
  --authorization-mode=RBAC \
  --cert-dir=$HOME/apiserver/certs \
  --bind-address=127.0.0.1 \
  --secure-port=6443 \
  --v=4 >/tmp/apiserver.log 2>&1 &
```

:white_check_mark: **Expect:** it starts. You didn't pass `--tls-cert-file`, so it generates a self-signed cert in `~/apiserver/certs`. Check that the cert is there.

:warning: **If it refuses to start**, check the ServiceAccount flags first. If the signing key flag is missing, the apiserver fails at startup with a validation error. It doesn't start and then fail later.

### 4. Point `kubectl` at it as each user

```sh
kubectl config set-cluster forge --server=https://127.0.0.1:6443 --insecure-skip-tls-verify=true
kubectl config set-credentials admin  --token=s3cr3t-admin
kubectl config set-credentials nobody --token=s3cr3t-nobody
kubectl config set-context admin  --cluster=forge --user=admin
kubectl config set-context nobody --cluster=forge --user=nobody
kubectl config use-context admin
```

:white_check_mark: **Expect:** `kubectl --context=admin get ns` lists `default`, `kube-node-lease`, `kube-public` and `kube-system`. `kubectl --context=nobody get ns` is refused with `Forbidden`, which proves the token was accepted and only authorization said no.

### 5. Look around

```sh
kubectl get --raw='/healthz?verbose'
kubectl api-resources | head -20
kubectl get namespaces
kubectl get nodes
etcdctl --endpoints=http://127.0.0.1:2379 get --prefix --keys-only /registry | head
```

:white_check_mark: **Expect:**

- `get nodes` returns `No resources found`, not an error. The resource type exists, but no node has ever registered.
- `get namespaces` shows `default` and `kube-system`, and maybe also `kube-public` and `kube-node-lease`. The apiserver created them when it started. No controller did.
- The etcd keys start with `/registry/`.

**Why:** the apiserver serves every built-in resource type from its own registry as soon as it starts. Things like nodes, pods running and namespaces being cleaned up all come from *other* components, and none of those are running.

### 6. Make a namespace you can't delete

```sh
kubectl create namespace probe
kubectl delete namespace probe --wait=false
kubectl get namespace probe
```

:white_check_mark: **Expect:** `probe` gets stuck in `Terminating` and stays there. A finalizer is blocking the delete, and no controller is running to clear it. Leave it stuck. [Phase 4](../../phases/04-controllers.md) explains why.

## Takeaway

> An apiserver is a store with a schema and a policy engine in front of it. It doesn't need a cluster to do either job.

## Write down

- [ ] The flags that turned out to be enough. Compare them with the "smallest set" from [lab 3](03-local-up-cluster-as-inventory.md). If the lists differ, one of them is wrong, and the running binary decides which.
- [ ] Where the self-signed serving cert was written.
- [ ] Any flag whose absence stopped startup, compared with the one you [couldn't find being read](02-every-flag-located-in-source.md) in lab 2.

## Clean up

**Leave everything running.** Labs 6 to 16 use this etcd and apiserver. If you stop them, restart them with the same `--data-dir` and flags and everything comes back. [Lab 17](17-a-ca-and-a-serving-cert-by-hand.md) stops both processes and deletes `~/apiserver/etcd-data`.
