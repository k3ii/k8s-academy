# Starting Rex sessions

A quick reference for creating Rex sessions, with the options that are actually
useful day to day. Written against Rex 1.0.1. Run `rex new --help` or
`rex run --help` to check against your installed version.

A **session** holds **windows** (tabs), and each window holds **blocks** (panes).

## `rex new`: create a session

```sh
rex new [LABEL] [flags] [-- COMMAND...]
```

With no command, the session's single terminal runs your shell.

| Option | What it does |
| --- | --- |
| `LABEL` | Name of the session, as shown by `rex ls` and used by `rex kill`. |
| `-c, --cwd DIR` | Start the terminal in `DIR`. |
| `--window LABEL` | Label the first window (tab). |
| `--env NAME=VALUE` | Set an environment variable. `--env NAME` copies it from your shell. Repeatable. It is saved with the terminal, so **don't use it for secrets**. |
| `--keep-open` | Keep the terminal open after `COMMAND` exits, so you can read its output. |
| `--shell SHELL` | Run `COMMAND` through `SHELL`'s login environment. `--shell=none` starts `COMMAND` directly. |
| `--interactive` | Also read interactive startup files such as `~/.zshrc`, for aliases, prompt setup and so on. |
| `--json` | Print the new session, window and block IDs as JSON (useful in scripts). |

### Examples

```sh
# Plain shell session, named
rex new work

# Shell in a project directory, with a labelled first tab
rex new academy -c ~/GitHub/k3ii/k8s-academy --window editor

# Session that runs a command and stays open when the command finishes
rex new build -c ~/src/app --keep-open -- make test

# Command that needs your aliases/functions from ~/.zshrc
rex new agent --interactive -- claude

# Environment variables (copy KUBECONFIG from this shell, set another one)
rex new k8s --env KUBECONFIG --env KUBE_EDITOR=nvim -- k9s

# Start a binary directly, without a login shell
rex new tool --shell=none -- /opt/tool/bin/x

# Capture the IDs in a script
sid=$(rex new logs --json | jq -r .session_id)
```

## Add tabs and panes to a session: `rex run`

`rex run` adds a terminal to an existing session. It opens a new tab unless you
pass `--split`. It accepts the same `-c`, `--env`, `--keep-open`, `--shell` and
`--interactive` options as `rex new`, plus these:

| Option | What it does |
| --- | --- |
| `-s, --session SESSION` | Target session (label, ID or ID suffix). Defaults to the session you're in. |
| `-w, --window WINDOW` | Target window. |
| `--split right\|left\|above\|below` | Open a pane next to the anchor block instead of a new tab. |
| `-b, --block BLOCK` | Anchor block for `--split` (defaults to the focused one). |
| `--ratio PCT` | Size of the new pane, 1 to 99 (default 50). |
| `--label TEXT` | Label the new block. |
| `--focus=false` | Don't steal focus. |
| `--wait` | Wait for the command and return its exit status. |

```sh
rex new dev -c ~/src/app
rex run -s dev -c ~/src/app --label server -- npm run dev
rex run -s dev --split=below --ratio 30 --focus=false -- tail -f app.log
rex run -s dev --wait -- go test ./...
```

## Sessions on another machine: `-S`

Put `-S HOST` **before** the command. `HOST` is a label from `rex hosts`, an
`ssh://` address, or a server address.

```sh
rex hosts check                         # known hosts and whether they answer
rex -S zain@factory new work            # session on factory's Rex server
rex -S ssh://factory new work           # same, through ssh directly
rex -S zain@factory ls
```

On the other machine, `localhost`, paths and programs refer to that machine.
A terminal started with a `-c` that doesn't exist there starts in `$HOME`,
and Rex doesn't report an error.

## Reaching your sessions from a phone (exposing a port)

Rex listens on ports **per server, not per session**, and a server's listeners
are fixed when it starts. Sessions live on the server, so every app connected
to the same server sees the same sessions. To use factory's existing sessions
(e.g. `twilight-river`) from the iPhone, the **main** server on factory must
listen on a TCP port. A separate second server would only show its own
sessions.

On factory, restart the main server with an extra TCP listener:

```sh
rex server stop && rex server start --extra-listen http://192.168.100.20:7297 --allow-anonymous
ss -ltn | grep 7297      # must show 192.168.100.20:7297
```

Then, in the iPhone Rex app, connect to `192.168.100.20:7297` and pick the
session from the list. Check that the phone is attached with:

```sh
rex -S zain@factory client ls    # iPhone shows as "anonymous over tcp"
```

Things to know:

- **Keep both commands on one line.** A Rex app connected to factory (e.g. on
  the Mac) reconnects within a second of `rex server stop` and starts a fresh
  server *without* your flags. `rex server start` then sees a server running
  and silently does nothing (the pid it prints doesn't change). If that
  happens, quit the Mac app briefly and run the line again.
- **Restarting ends every session.** Rex restores them, but their shells start
  fresh, so programs running in them are lost.
- **Factory's server is normally run by systemd** (`rex.socket` /
  `rex.service`). The command above runs it outside systemd, so after a reboot
  it comes back **without** port 7297. To hand it back to systemd (and close
  the port):

  ```sh
  rex server stop && systemctl --user start rex.socket
  ```

- To make the port permanent instead, add a systemd drop-in
  (`systemctl --user edit rex.service`) that resets `ExecStart=` and adds
  `--extra-listen http://192.168.100.20:7297 --allow-anonymous`.
- **No-restart alternative:** bridge the port to the server's socket while
  you need it, and close it with `rex kill phone-bridge`:

  ```sh
  rex new phone-bridge --keep-open -- \
    socat TCP-LISTEN:7297,bind=192.168.100.20,reuseaddr,fork \
          UNIX-CONNECT:/run/user/1000/rex/server.sock
  ```

- **Security:** `--allow-anonymous` (and the socat bridge) give **full shell
  access as `zain`, with no login, to anyone who can reach the port**. Bind to
  the LAN address, not `0.0.0.0`, because factory has public IPv6 addresses.
  For authenticated access, look at `rex server start --tailscale`.

## Managing sessions

```sh
rex ls                         # list sessions
rex session inspect work       # windows, blocks, layout
rex session rename new-name    # rename the current session
rex capture -s work -b BLOCK --trim   # read a pane's output
rex kill work                  # end the session and everything in it
```
