<a id="the-go-primer-program"></a>
# One program that exercises every primer construct

!!! abstract "At a glance"
    **You will build:** one small Go program that uses every construct in [module 1.6's list](../../phases/01-operate-shallow.md#m1-6), with a table-driven test that passes. [The checklist requires it](../../phases/01-operate-shallow.md#checklist).

    **Before you start:** no topology. You build on [`forge`](../../strands/lab-topologies.md#build-guest), which is up whatever topology runs. The cluster is already gone; [the incident note](24-the-incident-note.md) destroyed it.

## Why this matters

This is the last item in the phase's teaching order, and it has one job: to take the language out of the way before [P2](../../phases/02-etcd.md) opens the `k/k` source. The constructs only teach you something when they have to work together, so you write **one** program, not six toys.

This program is **not** one of [the eleven build-track artifacts](../../strands/build-mechanics.md#artifact-table), because [the phase has none](../../phases/01-operate-shallow.md#modules). No module path convention, version stamp or ship step applies. It's a few hundred lines in `build/01-go-primer/`.

## Build

A worker pool that fetches N things with a deadline is enough, and it forces all six constructs:

```
build/01-go-primer/
  go.mod
  fetch.go        the Fetcher interface and two implementations
  pool.go         the goroutines, the channel, the select, the WaitGroup
  errors.go       a typed error, wrapped and unwrapped
  pool_test.go    the table test
```

You can prove each of the six requirements by deleting it and watching something break.

### 1. Take a `context.Context` first

Every function that can block takes a `context.Context` as its first parameter. The caller sets a deadline, and the deadline cancels the context.

:white_check_mark: **Expect:** with the deadline set shorter than the work, the program returns early instead of finishing.

### 2. A producer, a `select` and a `WaitGroup`

A producer feeds a channel. A `select` has a `ctx.Done()` case. A `sync.WaitGroup` handles shutdown.

:white_check_mark: **Expect:** the program passes under `go test -race`.

:warning: **If the race detector fires,** it's usually one of two things. Either the workers write a shared counter or results map with no mutex, or `WaitGroup.Add` runs inside the goroutine instead of before it, so `Wait` can return while workers still write. Both are worth hitting once here rather than in a controller.

To see the first one on purpose, have every worker do `results[url] = body` into a plain map, or `count++` on a shared `int`, then run `go test -race`. It reports `WARNING: DATA RACE`, with both goroutines' stacks. Fix it with a `sync.Mutex`, or by sending results down a channel to one collector.

**Why not the loop variable?** Since Go 1.22, each `for` iteration gets its own variable, so a closure that captures it no longer races. That holds when `go.mod` says `go 1.22` or later.

### 3. An interface with two implementations

One is real and one is fake. The test uses the fake.

:white_check_mark: **Expect:** the test never touches the real implementation.

**Why:** every `Interface` type in `k/k` exists for this pattern. Using it here makes the fakes in [P4](../../phases/04-controllers.md) unremarkable.

### 4. Struct embedding, once

Use it deliberately, at the one place where composition genuinely reads better than a field.

:white_check_mark: **Expect:** you can say why embedding beats a named field there.

### 5. Wrapped errors

Put a typed error at the bottom. Wrap it with `fmt.Errorf("...: %w", err)` on the way up. At the top, use `errors.Is` and `errors.As`, *each* for what it's for.

:white_check_mark: **Expect:** `Is` compares against a sentinel value. `As` extracts a typed error. `%w` is what makes either work, through any number of layers of wrapping.

:warning: **If you mixed them up,** good. It's the most common Go error-handling bug, and it's worth making once on purpose. It usually needs a second pass.

### 6. One generic function

You only need enough to read generics, because `client-go` now uses them. A `Map[T, U]` over a slice is plenty.

:white_check_mark: **Expect:** it compiles and is called with at least one pair of types.

## Steps

### 1. Vet and test

```sh
cd build/01-go-primer
go vet ./...
go test -race -run Test -v ./...
go test -run TestFetch -count=1 ./...      # the table test, named cases in the output
```

:white_check_mark: **Expect:** `go vet` is clean, `go test -race` passes, and the output lists each table case by name.

:warning: **If the race detector finds something,** that's normal on the first honest attempt. See build step 2.

## Gate

Three conditions must hold:

- `go vet` is clean.
- `go test -race` passes.
- The table test names each case in its output, through `t.Run(tc.name, ...)`, instead of printing one pass line for the whole set.

The named subtests are the shape, not a nicety. Every test you'll read in `k/k` looks like this, and so will every test you write against `envtest` in [P4](../../phases/04-controllers.md).

## Takeaway

> One coherent program that forces context, channels, interfaces, embedding, wrapped errors and generics to coexist, and a race-clean table test that proves it.

## Write down

- [ ] Commit the program, with the output of `go test -race -v`. That transcript is the proof that the table test passed, which is what the checklist asks for.

## Clean up

If disk is tight on `forge`, run:

```sh
go clean -modcache
```

[`build-mechanics#p5-split`](../../strands/build-mechanics.md#p5-split) is the runbook, and the reason. No topology was used, so there's nothing to destroy.
