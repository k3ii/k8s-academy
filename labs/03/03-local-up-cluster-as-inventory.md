<a id="local-up-cluster-as-inventory"></a>
# The honest inventory: what a control plane minimally is

!!! abstract "At a glance"
    **You will learn:** `hack/local-up-cluster.sh` and your hand-wired cluster disagree about roughly a dozen flags. Every difference is either *a development shortcut* or *something you configured because nothing else would*. There are no leftovers.

    **Before you start:** [the hop table](01-hand-wire-the-control-plane.md), and [P1's two-column version of this table](../../phases/01-operate-shallow.md#m1-1), which had `local-up-cluster.sh` against kubeadm. No topology is used. You work on [`forge`](../../strands/lab-topologies.md#build-guest) with the clone from [lab 2](02-every-flag-located-in-source.md). You **read** the script. You don't run it.

## Why this matters

P1's table had no third column. You are now the third column. Comparing your flags with a script that Kubernetes developers use every day shows which of your flags are real requirements and which the script skips because it's only for development. The smallest set you end with is what a control plane minimally is. The gap between that and what you configured is why installers exist.

## Steps

### 1. Pull the invocations out of the script

Don't read the whole script. Pull out the functions that start each component. In the script they're declared as `function start_apiserver {`, so match on that:

```sh
cd ~/src/kubernetes
sed -n '/^function start_apiserver/,/^}/p' hack/local-up-cluster.sh
sed -n '/^function start_controller_manager/,/^}/p' hack/local-up-cluster.sh
sed -n '/^function start_kubelet/,/^}/p' hack/local-up-cluster.sh
sed -n '/^function start_kubescheduler/,/^}/p' hack/local-up-cluster.sh
```

:white_check_mark: **Expect:** four function bodies, each ending in a call that starts the binary with a long list of flags.

### 2. Build a table for each component

Use three columns: **flag · `local-up-cluster.sh` · yours**. Mark every row `both`, `dev-only` or `yours-only`.

:white_check_mark: **Expect:** a table for the apiserver, the controller-manager and the kubelet, with every row marked.

### 3. Explain each one-sided row

For each `dev-only` row, write what it turns *off*. For each `yours-only` row, write what would break without it. Be specific. "TLS" isn't an answer. "The controller-manager could no longer prove who it is, so every write it makes is anonymous" is.

:white_check_mark: **Expect:** one sentence per one-sided row.

### 4. Find rows that match but have different values

Look closely at `--authorization-mode`. The script sets it inline as `${AUTHORIZATION_MODE:-Node,RBAC}`, so its value depends on your environment.

:white_check_mark: **Expect:** a short list of `both` rows whose values differ, each with a reason.

### 5. Find what replaces your PKI

One row isn't a flag. Find where the script generates certificates (`generate_certs`) and say in one sentence what it does in place of the PKI you built by hand.

:white_check_mark: **Expect:** one sentence naming the script's CAs (by default a server CA, a client CA and a request-header CA) and how they sign the component certs.

### 6. Read the defaults the script depends on

```sh
grep -n 'ALLOW_PRIVILEGED\|AUTHORIZATION_MODE\|ENABLE_ADMISSION_PLUGINS\|SERVICE_ACCOUNT' hack/local-up-cluster.sh | head -40
```

:white_check_mark: **Expect:** each one is a shell variable with a default.

**Why:** the script's *real* flag list depends on the environment it runs in. Note which defaults you're reading.

### 7. Compare the components

:white_check_mark: **Expect:**

- The scheduler's diff is nearly empty. It's the same program in both cases, and its configuration isn't where the difficulty lives.
- The apiserver's diff is almost all security and aggregation.
- The kubelet's diff surprises people. It's mostly about *cgroups and the runtime*, not the API. That's [P6](../../phases/06-kubelet-node.md)'s subject arriving early.

## Takeaway

> Every flag a control plane needs is either a shortcut you can take in development or a job nothing else will do for you.

## Write down

- [ ] The three tables.
- [ ] One sentence: **the smallest set of flags you could delete from your cluster and still have it serve `kubectl get nodes`**.

## Clean up

Nothing was created. No topology is up.
