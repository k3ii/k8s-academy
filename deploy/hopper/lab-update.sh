#!/usr/bin/env bash
# Pulls the repo (scenarios, Go source) and the built site, and rebuilds and restarts
# lab-serve when the repo moved. Runs as root from lab-update.timer; git and go run as zain.
set -euo pipefail
repo=/home/zain/k8s-academy site=/home/zain/k8s-academy-site
as() { runuser -u zain -- "$@"; }

as git -C "$site" fetch -q origin gh-pages
as git -C "$site" reset -q --hard origin/gh-pages

old=$(as git -C "$repo" rev-parse HEAD)
as git -C "$repo" pull -q --ff-only
if [[ $old != $(as git -C "$repo" rev-parse HEAD) || ! -x $repo/bin/.lab ]]; then
  as bash -lc "cd $repo && go build -o bin/.lab ./cmd/lab"
  systemctl restart lab-serve
fi
