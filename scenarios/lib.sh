# Shared helpers, prepended to every scenario script by bin/lab. Runs on the node.
set -uo pipefail
_fail=0
k() { kubectl "$@"; }
# check "description" command...   prints ✅ or ❌, never aborts
check() {
  local d=$1; shift
  if "$@" >/dev/null 2>&1; then printf ' ✅ %s\n' "$d"; else printf ' ❌ %s\n' "$d"; _fail=1; fi
}
finish() { exit $_fail; }
# ensure_local_path: the pinned provisioner plus lp-now / lp-wait, as Phase 8 lab 4 builds them
ensure_local_path() {
  k get ns local-path-storage >/dev/null 2>&1 || \
    k apply -f https://raw.githubusercontent.com/rancher/local-path-provisioner/v0.0.39/deploy/local-path-storage.yaml >/dev/null
  for m in Immediate WaitForFirstConsumer; do
    n=lp-now; [ $m = WaitForFirstConsumer ] && n=lp-wait
    k get sc $n >/dev/null 2>&1 || k apply -f - >/dev/null <<YAML
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata: {name: $n}
provisioner: rancher.io/local-path
volumeBindingMode: $m
reclaimPolicy: Delete
YAML
  done
  k -n local-path-storage rollout status deploy/local-path-provisioner --timeout=120s >/dev/null
}
