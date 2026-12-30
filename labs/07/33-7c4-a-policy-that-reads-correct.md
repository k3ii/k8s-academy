<a id="7c4-a-policy-that-reads-correct"></a>
# 7.C4 — three policies that read correct, picked blind, named from the policy map in ten minutes

!!! abstract "At a glance"
    **You will learn:** to tell a faithful NetworkPolicy from an over-allowing one and a no-op one **from the eBPF policy map**, not from a `curl`. This is drill [7.C4](../../phases/07-networking.md#chaos), run as three blind rounds: a script applies one of three policies whose YAML reads correct to a hostile reviewer, and you name which one it is. The deliverable is the differential procedure you end up with: three checks in an order, each of which rules something out.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued, on Cilium. You need [lab 32](32-the-prediction-scored-at-the-datapath.md) for the scored semantics and the `pol`/`pol-other` namespaces, and [lab 30](30-a-drop-decided-by-a-map-entry.md) for the habit of treating a map dump as evidence and a request as an anecdote. Nothing is installed. This is a by-hand drill for [the reason the phase gives](../../phases/07-networking.md#chaos): reading the rule that broke *is* the exercise.

## Why this matters

Each of the three policies is a plausible transcription of one English sentence, and each has a different relationship to it. A reviewer reading the YAML already missed the difference. The two `curl`s most people would run can't tell two of the three apart. The policy map can tell all three apart in one dump. And the over-allowing policy produces no failure at all, so the only test that finds it is one people leave out.

## Setup

### 1. Write three policies and a picker

Write all three now, while you are calm, and then don't look at the directory again. The intent, in English, for all three: *pods labelled `app=a` in namespaces labelled `team=x` may reach `b`; nobody else may.*

```
~/7c4/a.yaml   ingress from {podSelector: app=a, namespaceSelector: team=x}   — one list element
~/7c4/b.yaml   ingress from two separate list elements, same two selectors
~/7c4/c.yaml   spec.podSelector: {matchLabels: {app: bb}}  — everything else identical to b
```

All three have `metadata.name`, select `app: b` (except `c`'s typo), and leave `policyTypes` to the API server.

```sh
mkdir -p ~/7c4
cat > ~/7c4/pick.sh <<'SH'
#!/bin/sh
set -e
f=$(ls ~/7c4/[abc].yaml | shuf -n1)
kubectl -n pol delete netpol --all >/dev/null 2>&1 || true
kubectl -n pol apply -f "$f" >/dev/null
echo "$f" > ~/7c4/.answer
date -Is
SH
chmod +x ~/7c4/pick.sh
```

:white_check_mark: **Expect:** three YAML files and an executable `pick.sh` in `~/7c4`.

**Why no `sudo` and no `/root`:** the script runs `kubectl`, which needs *your* kubeconfig. Under `sudo` it would read root's.

### 2. Add a pod for the negative test

```sh
kubectl get ns pol --show-labels                  # team=x must be there
kubectl -n pol run c --image=registry.k8s.io/e2e-test-images/agnhost:2.47 --labels app=c --command -- sleep 3600
B_NODE=$(kubectl -n pol get pod -l app=b -o jsonpath='{.items[0].spec.nodeName}')
CIL=$(kubectl -n kube-system get pod -l k8s-app=cilium -o name --field-selector spec.nodeName=$B_NODE)
```

:white_check_mark: **Expect:** `pol` carries `team=x`, pod `c` is `Running`, and `$CIL` names the Cilium agent on `b`'s node.

**Why `c`:** it's a pod in a `team=x` namespace that isn't `app=a`. The intent says it must be refused. It's the traffic you expect to be refused, which is the only traffic that exposes an over-allow.

## Steps

### 1. Run a round

Start a clock. Ten minutes. You may run anything except `cat ~/7c4/.answer` and anything that reveals the applied YAML. **`kubectl get netpol -o yaml` is off limits for the first five minutes**, because reading the policy is what a reviewer already did, and it didn't help.

```sh
~/7c4/pick.sh
kubectl -n kube-system exec $CIL -- cilium-dbg endpoint list | grep -E 'pol|POLICY'
EP=<b's endpoint id>
kubectl -n kube-system exec $CIL -- cilium-dbg bpf policy get $EP
kubectl -n kube-system exec $CIL -- cilium-dbg identity list | grep -E 'app=a|app=c|k8s:io.kubernetes.pod.namespace=pol'
kubectl -n pol exec a -- curl -sS -m3 -o /dev/null -w '%{http_code}\n' http://b:8080/hostname
kubectl -n pol-other exec a -- curl -sS -m3 -o /dev/null -w '%{http_code}\n' http://b.pol:8080/hostname
kubectl -n pol exec c -- curl -sS -m3 -o /dev/null -w '%{http_code}\n' http://b:8080/hostname
```

:white_check_mark: **Expect:** a named class, written down **before** you open `.answer`, plus the single command whose output decided it.

### 2. Read the map, not the requests

:white_check_mark: **Expect:**

- **The identity list is where this becomes readable.** Cilium compiles selectors into **numeric identities**, and the policy map for `b` lists the identities allowed to reach it. One peer with both selectors (AND) produces a *narrower* identity set than two peers (OR). The difference shows as a count of allowed keys: a small integer, in a dump, that answers a question the YAML can't.
- **The no-op is the fastest to name, and the most alarming.** `cilium endpoint list` shows policy enforcement disabled on `b`, while `kubectl get netpol` shows a policy that exists, is accepted, has no error, and selects nothing. **A typo in a label selector silently permits everything to the pods it meant to protect.** It's the same silence as [lab 23](23-a-policy-nobody-enforces.md), a policy nothing enforces, arriving by a different route.
- **The over-allow is the slowest, and it's the drill's real lesson: nothing is broken, so nothing shows up.** No drop event, no failing request, no alert. The `pol/a` and `pol-other/a` requests give the same answers as the faithful policy. Only `c`'s request, the one you expect to be refused, gets a `200`.

**Why it matters beyond policy:** that's a sentence about monitoring. An over-restrict announces itself. An over-allow never will.

### 3. Run three rounds and fill in the table

Repeat step 1 until you've done three rounds.

| Class | What the author meant | What the cluster does | The check that names it |
|---|---|---|---|
| Faithful (the control) | | | |
| Over-allow | | | |
| No-op | | | |

:white_check_mark: **Expect:** three rounds, each named from the map rather than from the `curl`s, and three filled rows.

## Gate

Name the class **before** opening `.answer`, and state the single command whose output decided it. The drill is passed when all three rounds are named from the map. The `pol/a` and `pol-other/a` requests can't distinguish the faithful policy from the over-allow. The map distinguishes all three in one dump.

:white_check_mark: **Expect:** three correct names, each with its deciding command.

## Takeaway

> A policy that is too strict fails loudly. A policy that is too loose fails silently, and only a request you expect to be refused will find it.

## Write down

- [ ] The three-row table, with your final differential procedure in order.
- [ ] The identity counts for the AND and OR forms.
- [ ] One sentence for a reviewer's checklist: the question to ask about any NetworkPolicy that reads correct, phrased so it takes ten seconds to answer. That sentence closes [the checklist's](../../phases/07-networking.md#checklist) policy item, which [lab 24](24-the-semantics-are-in-the-comments.md) opened, [lab 32](32-the-prediction-scored-at-the-datapath.md) tested, and this drill has now tried to fool you with three times.

## Clean up

```sh
kubectl -n pol delete netpol --all
kubectl delete ns pol pol-other
rm -rf ~/7c4
kubectl -n kube-system exec $CIL -- cilium-dbg endpoint list | grep -c 'Disabled' || true
```

**The topology stays.** [The capstone](34-the-capstone-a-network-you-wrote-and-a-drop-you-can-point-at.md) is next, and it needs this cluster, this CNI and one live policy. It's also where the topology finally goes.

??? info "Resource notes"
    One policy at a time on an existing cluster, plus one small pod. Nothing else.
