k delete ns orders --ignore-not-found --wait=true >/dev/null
for pv in $(k get pv -o jsonpath='{range .items[?(@.spec.claimRef.namespace=="orders")]}{.metadata.name}{" "}{end}'); do
  k delete pv "$pv" --ignore-not-found >/dev/null
done
k delete sc fast-ssd standard --ignore-not-found >/dev/null
k label nodes --all disktype- >/dev/null 2>&1 || true
