package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Pages on other origins allowed to drive the cluster. up and reset change it, so the
// API answers only these, plus pages it serves itself (--site).
var defaultOrigins = []string{
	"https://k3ii.github.io",
	"http://127.0.0.1:4321", "http://localhost:4321", // astro dev
}

// The site is built for GitHub Pages, under this path.
const base = "/k8s-academy/"

// serve runs the API, and with --site also serves the built site, so one process on a
// lab machine (hopper) gives every browser on the LAN live checks.
func (l *lab) serve(args []string) error {
	fs := flag.NewFlagSet("serve", flag.ExitOnError)
	addr := fs.String("addr", envOr("LAB_ADDR", "127.0.0.1:"+envOr("LAB_PORT", "7171")), "listen address; use 0.0.0.0:7171 to serve the LAN")
	site := fs.String("site", os.Getenv("LAB_SITE"), "directory holding the built site (web/dist, or a gh-pages checkout)")
	fs.Parse(args)
	origins := map[string]bool{}
	for _, o := range append(defaultOrigins, strings.Split(os.Getenv("LAB_ORIGINS"), ",")...) {
		if o = strings.TrimSpace(o); o != "" {
			origins[o] = true
		}
	}

	// One action at a time per challenge, so a poll can't race an up or reset.
	var mu sync.Mutex
	locks := map[string]*sync.Mutex{}
	lockFor := func(id string) *sync.Mutex {
		mu.Lock()
		defer mu.Unlock()
		if locks[id] == nil {
			locks[id] = &sync.Mutex{}
		}
		return locks[id]
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/ping", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]any{"ok": true, "host": l.host})
	})
	mux.HandleFunc("GET /api/check/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if !idRe.MatchString(id) {
			writeJSON(w, 404, map[string]any{"error": "not found"})
			return
		}
		lk := lockFor(id)
		lk.Lock()
		ts, _, err := l.check(id)
		lk.Unlock()
		since := l.started(id)
		if err == nil && since > 0 && allOK(ts) {
			l.setStarted(id, false) // solved: stop the clock, but report when it started
		}
		writeJSON(w, 200, map[string]any{"tasks": ts, "started": since, "now": time.Now().Unix(), "error": errString(err)})
	})
	mux.HandleFunc("POST /api/{action}/{id}", func(w http.ResponseWriter, r *http.Request) {
		action, id := r.PathValue("action"), r.PathValue("id")
		if (action != "up" && action != "reset") || !idRe.MatchString(id) {
			writeJSON(w, 404, map[string]any{"error": "not found"})
			return
		}
		lk := lockFor(id)
		lk.Lock()
		defer lk.Unlock()
		var buf bytes.Buffer
		err := l.run(id, action, &buf)
		if err == nil {
			l.setStarted(id, action == "up")
		}
		logTail := buf.String()
		if len(logTail) > 4000 {
			logTail = logTail[len(logTail)-4000:]
		}
		code := 200
		if err != nil {
			code = 500
		}
		writeJSON(w, code, map[string]any{"ok": err == nil, "log": logTail})
	})

	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		o := r.Header.Get("Origin")
		same := o == "http://"+r.Host || o == "https://"+r.Host
		if o != "" && !same && !origins[o] {
			writeJSON(w, 403, map[string]any{"error": "origin not allowed"})
			return
		}
		if o != "" && !same {
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", o)
			h.Set("Access-Control-Allow-Methods", "GET, POST")
			h.Set("Access-Control-Allow-Private-Network", "true")
			h.Set("Vary", "Origin")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(204)
			return
		}
		start := time.Now()
		mux.ServeHTTP(w, r)
		log.Printf("%s %s (%s)", r.Method, r.URL.Path, time.Since(start).Round(time.Millisecond))
	})

	if *site != "" {
		if _, err := os.Stat(filepath.Join(*site, "index.html")); err != nil {
			return fmt.Errorf("--site %s: no index.html; build it with `npm run build` in web/", *site)
		}
		mux.Handle("GET "+base, http.StripPrefix(strings.TrimSuffix(base, "/"), static(*site)))
		mux.Handle("GET /{$}", http.RedirectHandler(base, http.StatusFound))
	}

	where := "API only; open a challenge on the Pages site or astro dev"
	if *site != "" {
		where = "site at http://" + *addr + base
	}
	fmt.Printf("lab serve: http://%s, %s. Cluster %s, repo %s. Ctrl-C to stop.\n", *addr, where, l.host, l.root)
	return http.ListenAndServe(*addr, handler)
}

// static serves dir, answering a missing page with the site's own 404.html.
func static(dir string) http.Handler {
	files := http.FileServer(http.Dir(dir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := filepath.Join(dir, filepath.FromSlash(path.Clean("/"+r.URL.Path)))
		if st, err := os.Stat(p); err != nil || (st.IsDir() && !exists(filepath.Join(p, "index.html"))) {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(http.StatusNotFound)
			if b, err := os.ReadFile(filepath.Join(dir, "404.html")); err == nil {
				w.Write(b)
			}
			return
		}
		files.ServeHTTP(w, r)
	})
}

func exists(p string) bool { _, err := os.Stat(p); return err == nil }

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func allOK(ts []Task) bool {
	if len(ts) == 0 {
		return false
	}
	for _, t := range ts {
		if !t.OK {
			return false
		}
	}
	return true
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}
