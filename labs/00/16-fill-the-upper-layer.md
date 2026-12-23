<a id="fill-the-upper-layer"></a>
# Chaos drill 0.C4 — the writable layer fills

!!! abstract "At a glance"
    **You will learn:** when an overlay's `upper` directory runs out of space, writes fail with `ENOSPC` but reads from `lower` keep working. The process sees a filesystem that is full and also full of readable files, and nothing tells it which layer is which.

    **Before you start:** [`bare`](../../strands/lab-topologies.md#bare) is still up, and you are root. You need `/root/ovl/lower` from [lab 13](13-overlayfs-by-hand.md).

## Why this matters

A container's writable layer is an overlay `upper` directory. When it fills, the failures look odd: some files still read fine, some writes fail, and a one-byte change to an image file can fail on its own. This drill shows you that pattern on purpose, on a filesystem small enough to fill safely. It is the primitive under the kubelet's disk-pressure eviction in [Phase 6](../../phases/06-kubelet-node.md).

:warning: **Do not fill the guest's root filesystem.** `bare` has 20G, and a truly full `/` may not recover without a reprovision. That would cost you everything you've built in this phase. Step 1 puts `upper` and `work` on a 64MB loopback filesystem instead, so the fill stays contained and is easy to undo.

## Steps

### 1. Build a 64MB backing filesystem

```sh
truncate -s 64M /root/upper.img
mkfs.ext4 /root/upper.img
mkdir /mnt/upperfs
mount -o loop /root/upper.img /mnt/upperfs
mkdir /mnt/upperfs/{upper,work}
```

:white_check_mark: **Expect:** `findmnt /mnt/upperfs` shows a loop device mounted there, with empty `upper` and `work` directories inside.

### 2. Mount the overlay on the small filesystem

Use the `lower` from lab 13 and the new `upper` and `work`:

```sh
mount -t overlay overlay \
  -o lowerdir=/root/ovl/lower,upperdir=/mnt/upperfs/upper,workdir=/mnt/upperfs/work \
  /root/ovl/merged
```

:white_check_mark: **Expect:** `ls /root/ovl/merged` shows the `lower` files, including `edit`.

### 3. Record the sizes before filling

```sh
df -h /mnt/upperfs /root/ovl/merged
```

:white_check_mark: **Expect:** the merged mount reports the same size as `/mnt/upperfs`, not the size of the disk `lower` lives on.

**Why:** `df` on an overlay reports the *upper* filesystem's numbers. That's why `df` inside a container describes its writable layer, not its image.

### 4. Fill the layer

```sh
dd if=/dev/zero of=/root/ovl/merged/fill bs=1M ; echo "exit=$?"
```

:white_check_mark: **Expect:** `dd` stops with `No space left on device` and a non-zero exit status.

### 5. Test what still works

With the layer full, try each of these and record which succeed. Run `rm` last, because it frees the space.

```sh
cat /root/ovl/merged/keep              # a lower file
cat /root/ovl/merged/fill | wc -c      # the partly written file
echo x > /root/ovl/merged/newfile
echo more >> /root/ovl/merged/edit     # the interesting one: needs a copy-up
rm /root/ovl/merged/fill
```

Look at where things ended up, and at any kernel complaints:

```sh
ls -l /root/ovl/lower /mnt/upperfs/upper
dmesg | tail                           # overlayfs and ext4 complaints
```

:white_check_mark: **Expect:**

- Reads from `lower` work perfectly, because `lower` is on a different filesystem that isn't full.
- New writes fail with `ENOSPC`.
- **The append to `edit` fails.**

**Why:** appending one byte to a `lower` file means copying the whole file into `upper` first. So an operation that looks like it costs one byte fails on a full layer.

### 6. Free space and retry

Once `fill` is gone, run the failed operations again.

:white_check_mark: **Expect:** each one that failed in step 5 now works.

## Takeaway

> On a full writable layer, reads are fine, writes fail with `ENOSPC`, and copy-up fails worst of all.

This is the primitive under [Phase 6's](../../phases/06-kubelet-node.md) disk-pressure eviction. The kubelet's `nodefs`/`imagefs` thresholds watch exactly this filesystem.

## Write down

- [ ] The asymmetry: which operations worked and which failed on the full layer.
- [ ] What `df` on the merged mount reported, and where that number came from.
- [ ] The link forward to `nodefs`/`imagefs` eviction, in one line.

??? question "Check yourself"
    A container's app appends one line to a 500MB log file that shipped in the image. The writable layer has 100MB free. What happens?

    ??? success "Answer"
        The append fails with `ENOSPC`. The first write to a `lower` file copies the whole 500MB file into `upper`, and there isn't room for it.

## Clean up

```sh
umount /root/ovl/merged
umount /mnt/upperfs
losetup -D
rm /root/upper.img
```

Confirm that `losetup -a` shows no loop device and that `df -h` is back to its starting figures. Keep the guest up for the next lab.
