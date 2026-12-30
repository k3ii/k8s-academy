# Running the academy on hopper

hopper (10.10.10.110) serves the site **and** the lab API from one process, so the Tasks
panel on every challenge checks the `pair` cluster live. Open
<http://10.10.10.110:7171/k8s-academy/> from anywhere on the LAN.

```text
GitHub Actions ──build──▶ gh-pages branch ──git pull──▶ hopper: lab serve --site
                                                             │ ssh
                                                             ▼
                                                    pair-cp (10.10.10.130)
```

GitHub Pages carries the same site read-only. hopper needs **no Node**: CI builds the site,
and hopper only needs git, Go and ssh.

> **Anyone on the LAN can press Start solving and Reset**, which break and repair `pair`.
> That's the trade for not running anything on your laptop. Keep 7171 off the internet.

## One-time setup

1. **Go** (1.26 or newer) and git:

   ```sh
   sudo apt-get install -y git
   curl -fsSL https://go.dev/dl/go1.26.0.linux-amd64.tar.gz | sudo tar -C /usr/local -xz
   echo 'export PATH=$PATH:/usr/local/go/bin' >> ~/.profile
   ```

2. **An ssh key from hopper to `pair-cp`**, because the scenarios run there:

   ```sh
   ssh-keygen -t ed25519 -N '' -f ~/.ssh/id_ed25519
   ssh-copy-id zain@10.10.10.130
   ssh zain@10.10.10.130 kubectl get nodes   # must work with no prompt
   ```

3. **The two checkouts**, the repo and the built site:

   ```sh
   git clone https://github.com/k3ii/k8s-academy ~/k8s-academy
   git clone -b gh-pages --single-branch https://github.com/k3ii/k8s-academy ~/k8s-academy-site
   cd ~/k8s-academy && go build -o bin/.lab ./cmd/lab
   ```

4. **The units**:

   ```sh
   sudo cp deploy/hopper/lab-serve.service deploy/hopper/lab-update.{service,timer} /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now lab-serve lab-update.timer
   curl -s localhost:7171/api/ping     # {"ok":true}
   ```

## Day to day

- `lab-update.timer` pulls both checkouts every 10 minutes and rebuilds the binary when the
  repo changed. Run `sudo systemctl start lab-update` to pull right now.
- Logs: `journalctl -u lab-serve -f`.
- The CLI still works on hopper: `~/k8s-academy/bin/lab check 08-06`.
- Paths, user and port are set in `lab-serve.service`. Edit the copy in
  `/etc/systemd/system/`, or better, this one, then copy it again.
