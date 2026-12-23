"""Give every page its real title in the sidebar and the browser tab.

MkDocs only takes a page's title from its `# heading` when that heading is the first
thing in the file. Lab pages start with an `<a id>` anchor line instead, so MkDocs falls
back to the file name ("03 namespaces are inodes"). This hook reads the first `# `
heading instead.

Lab pages (`labs/NN/NN-*.md`) are also numbered ("3. A namespace is a file …"), so the
sidebar shows the order to do them in. Phase index pages (`labs/NN/README.md`) are
shortened to "Phase N · Topic", since the sidebar already sits under "Labs".
"""

import re

H1 = re.compile(r"^# (.+?)\s*$", re.M)
LAB = re.compile(r"^labs/(\d\d)/(\d\d)-[^/]+\.md$")
PHASE_INDEX = re.compile(r"^labs/(\d\d)/README\.md$")
PHASE_TITLE = re.compile(r"^Labs — Phase (\d+),\s*(.+)$")
KEEP_LOWER = {"etcd", "kubelet"}  # proper names that are written lowercase


def on_page_markdown(markdown, page, **kwargs):
    if page.is_homepage:
        return markdown  # keep the "Home" label from docs/.pages
    # Only look near the top, so a `# comment` inside a later code block is never used.
    m = H1.search("\n".join(markdown.splitlines()[:15]))
    if not m:
        return markdown
    title = re.sub(r"`([^`]*)`", r"\1", m.group(1))  # no backticks in nav labels
    src = page.file.src_uri

    if lab := LAB.match(src):
        page.title = f"{int(lab.group(2))}. {title}"
    elif PHASE_INDEX.match(src) and (p := PHASE_TITLE.match(title)):
        topic = p.group(2)
        if topic.split()[0].rstrip(",") not in KEEP_LOWER:
            topic = topic[0].upper() + topic[1:]
        page.title = f"Phase {p.group(1)} · {topic}"
    else:
        page.title = title
    return markdown
