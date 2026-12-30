// Command lab starts, checks and resets k8s-academy challenges on the factory-built
// `pair` cluster, and serves a local API so challenge pages can do the same.
//
//	lab up 08-06       break the cluster for challenge 08-06 and start its clock
//	lab check 08-06    run its checks (--json for machine output)
//	lab reset 08-06    put the cluster back
//	lab list           challenges that have scenario scripts
//	lab serve          local API for the lab pages, on 127.0.0.1:7171
//
// Scenarios are Bash: scenarios/<id>/{up,check,reset}.sh, each run on the control
// plane over ssh with scenarios/lib.sh prepended. Environment: LAB_HOST (ssh target,
// default zain@10.10.10.130), LAB_ROOT (repo root, found from the working directory
// otherwise), LAB_PORT, LAB_ORIGINS (extra allowed page origins, comma-separated).
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var idRe = regexp.MustCompile(`^[0-9]{2}-[0-9]{2}$`)

type lab struct {
	root, host, state string
}

// Task is one line of a check script's output.
type Task struct {
	OK   bool   `json:"ok"`
	Text string `json:"text"`
}

func main() {
	l, err := newLab()
	if err != nil {
		fatal(err)
	}
	args := os.Args[1:]
	if len(args) == 0 {
		usage()
	}
	cmd, rest := args[0], args[1:]
	switch cmd {
	case "list":
		ids, err := l.list()
		if err != nil {
			fatal(err)
		}
		fmt.Println(strings.Join(ids, "\n"))
	case "serve":
		fatal(l.serve(rest))
	case "up", "check", "reset":
		jsonOut := false
		var id string
		for _, a := range rest {
			if a == "--json" {
				jsonOut = true
			} else {
				id = a
			}
		}
		if !idRe.MatchString(id) {
			usage()
		}
		os.Exit(l.cli(cmd, id, jsonOut))
	default:
		usage()
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, `usage: lab up|check|reset <id>   e.g. lab up 08-06
       lab check <id> --json
       lab list
       lab serve [--addr 127.0.0.1:7171] [--site web/dist]`)
	os.Exit(2)
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, "lab:", err)
	os.Exit(1)
}

func newLab() (*lab, error) {
	root := os.Getenv("LAB_ROOT")
	if root == "" {
		var err error
		if root, err = findRoot(); err != nil {
			return nil, err
		}
	}
	host := os.Getenv("LAB_HOST")
	if host == "" {
		host = "zain@10.10.10.130"
	}
	state := os.Getenv("XDG_STATE_HOME")
	if state == "" {
		home, _ := os.UserHomeDir()
		state = filepath.Join(home, ".local", "state")
	}
	state = filepath.Join(state, "k8s-academy")
	if err := os.MkdirAll(state, 0o755); err != nil {
		return nil, err
	}
	return &lab{root: root, host: host, state: state}, nil
}

// findRoot walks up from the working directory, then from the binary, to the repo
// that holds scenarios/lib.sh.
func findRoot() (string, error) {
	starts := []string{}
	if wd, err := os.Getwd(); err == nil {
		starts = append(starts, wd)
	}
	if exe, err := os.Executable(); err == nil {
		starts = append(starts, filepath.Dir(exe))
	}
	for _, d := range starts {
		for {
			if _, err := os.Stat(filepath.Join(d, "scenarios", "lib.sh")); err == nil {
				return d, nil
			}
			parent := filepath.Dir(d)
			if parent == d {
				break
			}
			d = parent
		}
	}
	return "", errors.New("can't find the academy repo (scenarios/lib.sh); run from inside it or set LAB_ROOT")
}

func (l *lab) list() ([]string, error) {
	ents, err := os.ReadDir(filepath.Join(l.root, "scenarios"))
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, e := range ents {
		if e.IsDir() && idRe.MatchString(e.Name()) {
			ids = append(ids, e.Name())
		}
	}
	return ids, nil
}

// run pipes lib.sh plus the scenario's script into bash on the control plane.
func (l *lab) run(id, action string, out io.Writer) error {
	lib, err := os.ReadFile(filepath.Join(l.root, "scenarios", "lib.sh"))
	if err != nil {
		return err
	}
	script, err := os.ReadFile(filepath.Join(l.root, "scenarios", id, action+".sh"))
	if err != nil {
		return fmt.Errorf("no %s script for challenge %s", action, id)
	}
	cmd := exec.Command("ssh", "-o", "BatchMode=yes", "-o", "LogLevel=ERROR", "-o", "ConnectTimeout=10", l.host, "bash", "-s")
	cmd.Stdin = io.MultiReader(bytes.NewReader(lib), strings.NewReader("\n"), bytes.NewReader(script))
	cmd.Stdout, cmd.Stderr = out, out
	return cmd.Run()
}

var lineRe = regexp.MustCompile(`^\s*(✅|❌)\s+(.*)$`)

func parseTasks(out string) []Task {
	var ts []Task
	for _, ln := range strings.Split(out, "\n") {
		if m := lineRe.FindStringSubmatch(ln); m != nil {
			ts = append(ts, Task{OK: m[1] == "✅", Text: m[2]})
		}
	}
	return ts
}

// check runs the check script. It returns the parsed tasks and the raw output;
// a failing check is not an error, only a script that printed no checks is.
func (l *lab) check(id string) ([]Task, string, error) {
	var buf bytes.Buffer
	err := l.run(id, "check", &buf)
	ts := parseTasks(buf.String())
	if len(ts) == 0 {
		if err == nil {
			err = errors.New("the check script printed no checks")
		}
		return nil, buf.String(), fmt.Errorf("%w: %s", err, strings.TrimSpace(buf.String()))
	}
	return ts, buf.String(), nil
}

// The clock: a file holding the Unix time `lab up` finished.
func (l *lab) startFile(id string) string { return filepath.Join(l.state, id+".start") }

func (l *lab) started(id string) int64 {
	b, err := os.ReadFile(l.startFile(id))
	if err != nil {
		return 0
	}
	n, _ := strconv.ParseInt(strings.TrimSpace(string(b)), 10, 64)
	return n
}

func (l *lab) setStarted(id string, on bool) {
	if on {
		os.WriteFile(l.startFile(id), []byte(strconv.FormatInt(time.Now().Unix(), 10)), 0o644)
	} else {
		os.Remove(l.startFile(id))
	}
}

func elapsed(since int64) string {
	s := time.Now().Unix() - since
	return fmt.Sprintf("%dm%02ds", s/60, s%60)
}

func (l *lab) cli(cmd, id string, jsonOut bool) int {
	switch cmd {
	case "up":
		if err := l.run(id, "up", os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "lab:", err)
			return 1
		}
		l.setStarted(id, true)
		fmt.Printf("\n🔥 Challenge %s is live. Run `lab check %s` when you think it's fixed.\n", id, id)
	case "reset":
		if err := l.run(id, "reset", os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "lab:", err)
			return 1
		}
		l.setStarted(id, false)
		fmt.Printf("↺ %s reset.\n", id)
	case "check":
		ts, raw, err := l.check(id)
		since := l.started(id)
		if jsonOut {
			json.NewEncoder(os.Stdout).Encode(map[string]any{"tasks": ts, "started": since, "error": errString(err)})
		} else if err != nil {
			fmt.Fprint(os.Stderr, raw)
			fmt.Fprintln(os.Stderr, "lab:", err)
			return 1
		} else {
			fmt.Print(raw)
		}
		if err != nil {
			return 1
		}
		for _, t := range ts {
			if !t.OK {
				if !jsonOut {
					fmt.Println("\nNot yet. Fix what's ❌ and run it again.")
					if since > 0 {
						fmt.Println("⏱  " + elapsed(since) + " since lab up")
					}
				}
				return 1
			}
		}
		if !jsonOut {
			fmt.Println("\n🎉 All checks pass.")
			if since > 0 {
				fmt.Println("⏱  " + elapsed(since) + " since lab up")
			}
		}
		l.setStarted(id, false)
	}
	return 0
}

func errString(err error) any {
	if err == nil {
		return nil
	}
	return err.Error()
}
