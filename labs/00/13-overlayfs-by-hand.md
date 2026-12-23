<a id="overlayfs-by-hand"></a>
# Predict which layer a write lands in

!!! abstract "At a glance"
    **You will learn:** to predict, before looking, whether a write lands in `upper` as a new file, in `upper` as a copy-up of a `lower` file, or as a whiteout. In all three cases the `lower` directory is never modified.

    **You will build:** an overlay mount at `/root/ovl/merged`. Leave the directories on disk afterwards.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root.

## Why this matters

Every container image is a stack of read-only layers with one writable layer on top. That's overlayfs. Once you can predict where each write lands, you can explain why images grow, why deleting a file doesn't make an image smaller, and why one small edit to a large file is expensive. [Lab 16](16-fill-the-upper-layer.md) fills the upper layer on purpose.

## Steps

### 1. Build the four directories

```sh
mkdir -p /root/ovl/{lower,upper,work,merged}
```

:white_check_mark: **Expect:** four empty directories under `/root/ovl`.

### 2. Populate `lower`

Three files, each with distinct content:

```sh
echo keep   > /root/ovl/lower/keep
echo edit   > /root/ovl/lower/edit
echo remove > /root/ovl/lower/remove
```

:white_check_mark: **Expect:** three files in `lower`. Treat `lower` as read-only from now on. You'll check later that it stayed untouched.

### 3. Mount the overlay

```sh
mount -t overlay overlay -o lowerdir=/root/ovl/lower,upperdir=/root/ovl/upper,workdir=/root/ovl/work /root/ovl/merged
mount | grep overlay
```

:white_check_mark: **Expect:** `merged` shows `keep`, `edit` and `remove`, and `mount` lists the overlay.

### 4. Predict, then write

**Predict first.** For each command, write down where you expect the result to appear before you run it:

```sh
echo new > /root/ovl/merged/created
echo more >> /root/ovl/merged/edit
rm /root/ovl/merged/remove
cat /root/ovl/merged/keep
```

Now run all four, and list both layers side by side:

```sh
ls -laR /root/ovl/lower /root/ovl/upper
cat /root/ovl/lower/edit
```

:white_check_mark: **Expect:**

- `created` appears only in `upper`.
- `edit` is **copied up whole** on the first write. `upper/edit` holds the complete modified file. `lower/edit` is byte for byte what you wrote in step 2: unchanged, one line.
- `keep` is served from `lower` and never appears in `upper`.

### 5. Look at what `rm` left behind

```sh
ls -l /root/ovl/upper/remove
```

:white_check_mark: **Expect:** a **character device with major:minor 0:0**.

**Why:** this is a whiteout. It hides a read-only layer's file without touching it.

### 6. Add a second lower layer

Create `lower2` with a file whose name already exists in `lower`, then remount with both lower layers:

```sh
mkdir -p /root/ovl/lower2
echo from-lower2 > /root/ovl/lower2/keep
umount /root/ovl/merged
mount -t overlay overlay -o lowerdir=/root/ovl/lower2:/root/ovl/lower,upperdir=/root/ovl/upper,workdir=/root/ovl/work /root/ovl/merged
cat /root/ovl/merged/keep
```

:white_check_mark: **Expect:** the **leftmost** lower directory wins.

**Why:** that's why image layers are listed newest first.

## Takeaway

> Changing one byte of a 1GB file in a lower layer copies 1GB into the upper layer before the write completes.

That's the mechanism behind "why is my container image so big", and behind [the disk-fill drill](16-fill-the-upper-layer.md) you'll run shortly.

## Write down

- [ ] The four outcomes from step 4: new file, copy-up, whiteout, served from lower.
- [ ] The copy-up cost in one line.

??? question "Check yourself"
    A Dockerfile downloads a 500MB file in one layer and deletes it in the next. How big is the image?

    ??? success "Answer"
        Still over 500MB. The delete only adds a whiteout in the newer layer. The older layer, which holds the file, is read-only and still ships.

## Clean up

```sh
umount /root/ovl/merged
```

Leave the directories in place. [`pivot_root`](14-pivot-root-vs-chroot.md) and [the capstone](20-container-from-scratch.md) both build on this tree. Keep the guest up.
