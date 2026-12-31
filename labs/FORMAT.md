# Lab format

Every lab page follows this shape. The worked examples are
[`00/03-namespaces-are-inodes.md`](00/03-namespaces-are-inodes.md) (short lab) and
[`03/05-hand-start-an-apiserver.md`](03/05-hand-start-an-apiserver.md) (heavy lab with setup).

## Goals

- **Concise, not sparse.** Cut repetition, asides and over-linking. Keep the *why*.
- **Feedback at every step.** Each step ends with its own ✅ **Expect** line, so the learner sees a mistake at the step where it happens.
- **Scannable.** Real `##` and `###` headings, so the site's "On this page" rail works as a table of contents.
- **Optional detail is collapsed.** Resource and memory notes, background reading and side explanations go in `???` boxes.

## Skeleton

```markdown
<a id="EXISTING-ID"></a>          ← keep exactly as it was
# Existing title                  ← keep the title

!!! abstract "At a glance"
    **You will learn:** / **You will build:** one or two sentences.

    **Before you start:** topology link, what must already be running, and the earlier lab this depends on.

    **Keep it running:** (only if later labs reuse what this one creates)

## Why this matters

One short paragraph (3–5 sentences): why the lab exists, and how it connects to the labs before and after it.

## Setup                          ← only if there is real setup

### 1. …

## Steps

### 1. Verb-first step title

One line of context if needed.

    ```sh
    commands
    ```

:white_check_mark: **Expect:** what the learner should see. Use bullets when there are several results.

**Why:** one line, only on the results that teach something.

:warning: **If …** a likely failure and how to recognise it (optional).

## Takeaway

> The one sentence to remember.

Optional: one or two lines on where this leads.

## Write down

- [ ] What to record (2–3 items).

??? question "Check yourself"     ← optional, include when a good question exists
    Question?

    ??? success "Answer"
        Answer.

## Clean up

Commands, then one line on whether the topology stays up for the next lab.

??? info "Resource notes" / "Background reading"   ← optional, collapsed
```

## Rules

- **Change the wording, never the content.** Keep every command, flag, file path, number, version, IP address and VM ID exactly as written. Don't invent commands or results. If a command made the shell hang or depended on a variable that was never set, a small fix is fine (`--wait=false`, `PID=$(…)`), but say so in the PR.
- **Keep the anchor and the title.** Keep the `<a id>` on line 1 and the `#` title as they were. Keep any other `<a id>` that a link elsewhere points at.
- **Keep the links that guide the learner:** the topology, the labs this depends on, the next lab, and the phase module. Drop links that are only references.
- **Put things in the order the learner needs them.** A step that must come first (for example resizing a VM before a build) goes first, not in a footnote.
- **Map the old sections like this:**

| Old | New |
|---|---|
| **Claim** / **Artifact** | **You will learn** / **You will build** in "At a glance" |
| **Rests on** / **Topology** | **Before you start** |
| **Setup** | `## Setup` |
| **Do** / **Build** / **Read** + **Observe** | `## Steps`. Commands from Observe go into the step they check |
| **Expect** | split into the step-level ✅ **Expect** lines, plus **Why** |
| **Write down** | `## Write down` checklist, and a `## Takeaway` quote for the key sentence |
| **Footprint note** | `??? info "Resource notes"`, unless it contains a required action, which becomes a step |
| **Gate** / **Verify from outside** | Keep as its own `##` section with the same name |
| **Teardown** | `## Clean up` |

- **Use plain English:** short sentences, active voice, second person.
- **Phase index (`NN/README.md`):** a short intro, the "How each lab works" tip box, a "What's running when" table, and lab tables grouped by module with links to the module reading. Every lab must still be listed (the anchor checker enforces this).
- **Check before committing:** `python3 strands/check-anchors.py` must report 0 problems.
