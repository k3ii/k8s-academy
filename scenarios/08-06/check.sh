# A claim is healthy if it is Bound, or if it waits on a WaitForFirstConsumer class
# whose provisioner is actually running (local-path). Anything else is still broken.
healthy() {
  local c=$1 phase sc mode prov
  phase=$(k -n orders get pvc "$c" -o jsonpath='{.status.phase}') || return 1
  [ "$phase" = Bound ] && return 0
  sc=$(k -n orders get pvc "$c" -o jsonpath='{.spec.storageClassName}')
  [ -n "$sc" ] || return 1
  mode=$(k get sc "$sc" -o jsonpath='{.volumeBindingMode}') || return 1
  prov=$(k get sc "$sc" -o jsonpath='{.provisioner}')
  [ "$mode" = WaitForFirstConsumer ] && [ "$prov" = rancher.io/local-path ]
}
for c in amber birch cedar ember; do
  check "pvc/$c is Bound, or healthily waiting for its first consumer" healthy $c
done
check "pvc/delta is Bound" test "$(k -n orders get pvc delta -o jsonpath='{.status.phase}')" = Bound
check "pod/orders-api is Running, with pvc/delta mounted" test \
  "$(k -n orders get pod orders-api -o jsonpath='{.status.phase}/{.spec.volumes[?(@.name=="data")].persistentVolumeClaim.claimName}')" = Running/delta
check "pvc/amber still asks for at least 5Gi" test \
  "$(k -n orders get pvc amber -o jsonpath='{.spec.resources.requests.storage}' | tr -d Gi)" -ge 5
check "rule: no node was relabelled (no disktype label anywhere)" \
  test -z "$(k get nodes -l disktype -o name)"
finish
