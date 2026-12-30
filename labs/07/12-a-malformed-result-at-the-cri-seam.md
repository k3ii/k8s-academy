<a id="a-malformed-result-at-the-cri-seam"></a>
# Break `ADD` on purpose and follow the error back across the seam P6 could only name

!!! abstract "At a glance"
    **You will learn:** a CNI failure appears in **containerd's** log first and in the kubelet's pod event second, in that order, and the kubelet never executes your binary at all. [P6](../../phases/06-kubelet-node.md) named `kubelet-cri-networking.md` as the seam it could not open. The shape of this failure opens it.

    **Before you start:** [`pair`](../../strands/lab-topologies.md#pair), continued. You need [lab 11](11-two-nodes-two-pod-cidrs-no-route.md)'s working state: a break is only legible against something that worked ten minutes ago. The break stays on `.131`. The control plane keeps working, so `kubectl` works while pod networking on the worker is dead.

## Why this matters

In P6 you watched the kubelet ask for a sandbox and get one back. Here you make that request fail inside the runtime and read the error at each hop. The two breaks you make are the two a plugin author actually ships: a result that parses but says nothing, and a stray debug line on stdout.

## Steps

### 1. Predict from the doc before breaking anything

Read `kubelet-cri-networking.md` and answer three questions:

| Question | Where the answer is |
|---|---|
| Which process executes the CNI binary: the kubelet or the container runtime? | the doc's division of responsibility |
| How does the pod's IP get from the plugin's result back to `pod.status.podIP`? | the CRI `PodSandboxStatus` network field |
| What is the kubelet's remaining networking responsibility, once the runtime owns CNI? | the short list at the end, shorter than most people expect |

:white_check_mark: **Expect:** three written answers.

**Why:** the logs you collect next confirm or refute them. A prediction that survives is worth more than an observation you had no expectation about.

### 2. Break it the first way: valid JSON, empty result

Make `ADD` print `{"cniVersion":"1.0.0"}` and exit 0, with no interfaces and no `ips`:

```sh
cd ~/src/k8s-academy/build/07-cni-academy
# make ADD print `{"cniVersion":"1.0.0"}` and exit 0 — no interfaces, no ips
GOOS=linux GOARCH=amd64 go build -o /tmp/academy ./cmd/academy
scp /tmp/academy zain@10.10.10.131:/tmp/ && ssh zain@10.10.10.131 'sudo install -m0755 /tmp/academy /opt/cni/bin/academy'
kubectl -n mynet delete pod -l app=web
kubectl -n mynet get pods -o wide
kubectl -n mynet describe pod <one of them> | sed -n '/Events/,$p'
```

:white_check_mark: **Expect:** pods stuck in `ContainerCreating`, and repeated `FailedCreatePodSandBox` events reading `Failed to create pod sandbox: rpc error: code = Unknown desc = failed to setup network for sandbox "<id>": failed to find network info for sandbox "<id>"`.

**Why:** your plugin exited 0, so there is no plugin error text. containerd wrote this message itself: after `ADD` it looks for an address on `eth0` in the result, and fails the sandbox when there is none. It is the same error the omitted-`ips` row in [lab 10](10-the-plugin-the-kubelet-calls.md) produces.

### 3. Collect the evidence in order

Keep the timestamps:

```sh
ssh zain@10.10.10.131 'sudo journalctl -u containerd -o short-precise --since "-3 min" | grep -i -e cni -e network -e sandbox | tail -20'
ssh zain@10.10.10.131 'sudo journalctl -u kubelet    -o short-precise --since "-3 min" | grep -i -e "failed to setup network" -e sandbox | tail -20'
ssh zain@10.10.10.131 'sudo crictl pods | head; sudo crictl inspectp <the failing sandbox id> | jq .status.network'
```

:white_check_mark: **Expect:**

- containerd's `RunPodSandbox ... failed` line first, carrying the `failed to setup network for sandbox` text;
- the kubelet's line a moment later: a wrapper around the CRI `RunPodSandbox` error, with containerd's text carried through it. The kubelet is repeating what it was told.
- the failing sandbox id **not** in `crictl pods`, and `crictl inspectp` answering with a `NotFound` error.

**Why:** containerd cleans up a sandbox whose network setup failed. It tears the network down, which calls your plugin's `DEL`, and deletes the sandbox. The kubelet then retries with a new sandbox id. So each failed `ADD` is followed by a `DEL`, and the only lasting evidence is the log line.

### 4. Break it the second way: a stray line on stdout

Make `ADD` write `reserving address\n` to stdout before the result. This is what a leftover `fmt.Println` debug line does:

```sh
# make ADD write "reserving address\n" to stdout before the result
```

Rebuild, reinstall, delete the pods and collect the same evidence as in steps 2 and 3.

:white_check_mark: **Expect:** the same `ContainerCreating` from `kubectl`, but the event now ends `plugin type="academy" failed (add): failed to unmarshal raw result: invalid character 'r' looking for beginning of value`.

**Why:** extra bytes on stdout make the result unparseable, so the runtime reports a JSON error instead of anything about your network. The path from the pod event to the real cause gets one hop longer. **A plugin's stdout is a protocol; logging is what stderr is for.** It costs one line of code to get wrong.

### 5. Fix it and confirm the repair path was never blocked

Unlike [P3's `caBundle` drill](../../phases/03-api-machinery.md#chaos), nothing here wedges what you need to fix it. The API server is on the other node and `kubectl` never stopped working.

```sh
# restore the correct ADD, rebuild, reinstall
kubectl -n mynet delete pod -l app=web
kubectl -n mynet get pods -o wide
```

:white_check_mark: **Expect:** three `web` pods `Running` again, with addresses in `10.98.0.0/24`.

## Takeaway

> The kubelet never runs a CNI plugin. It asks containerd for a sandbox, and every CNI error it reports is containerd's error, passed back across the CRI.

## Write down

- [ ] The three predictions from step 1, with the log evidence that confirmed or refuted each.
- [ ] The two error texts, and which one came from containerd rather than from libcni.
- [ ] One sentence naming which process P6's trace would have had to instrument to see the CNI call at all. That sentence closes the seam.

## Clean up

The plugin is back to working and the three pods are back. **The topology stays.** [Lab 13](13-a-second-plugin-in-the-chain.md) goes back to `forge` for one more thing artifact 1 needs.

??? info "Resource notes"
    Nothing. A rebuild and an `scp`.
