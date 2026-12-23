<a id="three-control-planes"></a>
# Three control planes, one comparison, written from your own notes

!!! abstract "At a glance"
    **You will build:** [objective 8](../../phases/03-api-machinery.md#objectives)'s deliverable. It's a written comparison of the three control planes this phase put in front of you. Every row must come from something you did, not something you read.

    **Before you start:** everything. The hand-wired cluster from [module 3.0](01-hand-wire-the-control-plane.md), the kubeadm cluster you used for modules 3.3 to 3.5, and [k0s](42-k0s-in-one-binary.md). Two of the three no longer exist. That's why this lab is a write-up, and why the earlier write-downs were required. It runs on [`k0s-light`](../../strands/lab-topologies.md#k0s-light), for the last time. You need it running to check the k0s column rather than remember it.

## Why this matters

Choosing a distribution is a choice about what you'll be able to see when things break. A table built from your own evidence is worth more than any vendor comparison. The harder question is what each one hides. That's what you won't be able to debug six months from now, because you were never shown the seam.

## Steps

### 1. Fill in the table

Every cell must trace back to a note you took or a command you can still run:

| | Very Hard Way | kubeadm | k0s |
|---|---|---|---|
| Processes in the control plane | | | |
| What supervises them | | | |
| Where etcd runs | | | |
| Who signed the certificates | | | |
| Number of flags you chose yourself | | | |
| How a component is restarted | | | |
| Smallest failure that takes it all down | | | |
| Where the configuration lives on disk | | | |
| Time from nothing to serving | | | |
| What you would have to change to add a second control-plane node | | | |

:white_check_mark: **Expect:** nine rows filled from your notes. The last row is still empty.

:warning: **The k0s "Where etcd runs" cell** has a twist. With `--single`, k0s doesn't run etcd at all. It runs kine on SQLite. Check it with `ps` before you write it down.

### 2. Answer the last row by reading

You haven't built a second control-plane node, and you won't here. [`ha`](../../strands/lab-topologies.md#ha) is [Phase 11](../../phases/11-synthesis.md)'s topology, and this phase doesn't have room for it. For each of the three, name the specific thing: the flag, the command or the config stanza.

:white_check_mark: **Expect:** three concrete answers, each a command, a flag or a config stanza, with where you read it.

### 3. Write the paragraph

Answer the question the table exists for, in a paragraph, not a cell: **what does each of the three make easy, and what does each make invisible?**

Each one hides something the one before it doesn't. But the ordering isn't a straight line. k0s hides more than kubeadm in one respect and less in another. Find that respect.

:white_check_mark: **Expect:** one paragraph, three distributions, and one named respect in which k0s shows more than kubeadm.

### 4. Check one claim live

Pick the claim in your table you're least sure of. Check it on the cluster that's still running.

:white_check_mark: **Expect:** a command and its output beside that cell.

## Takeaway

> The flag count isn't a measure of control. It's a measure of how many decisions you were made to have an opinion about.

The Very Hard Way's number is high because you had to decide things that have one correct answer. The difference between a decision worth making and a decision worth defaulting is the whole case for a distribution. You can now argue it from evidence.

## Write down

- [ ] The table.
- [ ] The paragraph.

This *is* the deliverable. There is no separate write-down.

??? question "Check yourself"
    Your k0s install used `--single`. What stops you adding a second controller to it?

    ??? success "Answer"
        `--single` defaults the datastore to kine on a local SQLite file. A SQLite datastore isn't joinable, so a second controller has nothing to share. You would install the controllers without `--single`, so they use etcd (or point kine at a shared SQL database).

## Clean up

Nothing was created.

**Destroy `k0s-light`:**

```sh
just tofu labs destroy
```

[The capstone](45-the-capstone-trace.md) is next. It re-provisions its own cluster. Its resource notes explain why that re-provision is the phase's one deliberate repeat.
