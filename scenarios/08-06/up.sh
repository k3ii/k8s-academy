# Challenge 08-06: five claims in `orders`, each Pending for a different reason.
ensure_local_path
k create ns orders --dry-run=client -o yaml | k apply -f - >/dev/null
k apply -f - >/dev/null <<'YAML'
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata: {name: fast-ssd}
provisioner: example.com/nope
volumeBindingMode: Immediate
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: amber, namespace: orders}
spec: {accessModes: [ReadWriteOnce], storageClassName: "", resources: {requests: {storage: 5Gi}}}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: birch, namespace: orders}
spec: {accessModes: [ReadWriteOnce], storageClassName: standard, resources: {requests: {storage: 1Gi}}}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: cedar, namespace: orders}
spec: {accessModes: [ReadWriteOnce], storageClassName: fast-ssd, resources: {requests: {storage: 1Gi}}}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: delta, namespace: orders}
spec: {accessModes: [ReadWriteOnce], storageClassName: lp-wait, resources: {requests: {storage: 1Gi}}}
---
apiVersion: v1
kind: Pod
metadata: {name: orders-api, namespace: orders}
spec:
  terminationGracePeriodSeconds: 1
  nodeSelector: {disktype: nvme}
  containers:
  - name: app
    image: busybox:1.37
    command: [sh, -c, 'sleep infinity']
    volumeMounts: [{name: data, mountPath: /data}]
  volumes:
  - name: data
    persistentVolumeClaim: {claimName: delta}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: ember, namespace: orders}
spec: {accessModes: [ReadWriteMany], storageClassName: lp-now, resources: {requests: {storage: 1Gi}}}
YAML
sleep 5
k -n orders get pvc,pod
