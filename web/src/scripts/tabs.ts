// Turns <div class="tabs"><section class="tab" data-label> from the converter into a
// segmented control.
export function activate(tabs: HTMLElement, i: number) {
  tabs.querySelectorAll<HTMLElement>(":scope > .tab").forEach((s, j) => s.classList.toggle("on", i === j));
  document.querySelectorAll<HTMLButtonElement>(`[data-tab-of="${tabs.id}"]`).forEach((b) => b.classList.toggle("on", +b.dataset.tab! === i));
  tabs.dispatchEvent(new CustomEvent("tab", { detail: i }));
}

let n = 0;
document.querySelectorAll<HTMLElement>(".prose .tabs").forEach((tabs) => {
  // A challenge's first block is Problem/Solution; the layout renders its buttons.
  const main = tabs.parentElement!.hasAttribute("data-challenge") && tabs === tabs.parentElement!.querySelector(":scope > .tabs");
  tabs.id ||= main ? "challenge" : `tabs-${n++}`;
  const sections = [...tabs.querySelectorAll<HTMLElement>(":scope > .tab")];
  if (!main) {
    const seg = document.createElement("div");
    seg.className = "seg";
    seg.innerHTML = sections.map((s, i) => `<button data-tab-of="${tabs.id}" data-tab="${i}">${s.dataset.label}</button>`).join("");
    tabs.prepend(seg);
  }
  activate(tabs, 0);
});

document.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-tab-of]");
  if (!b) return;
  const tabs = document.getElementById(b.dataset.tabOf!);
  if (tabs) activate(tabs, +b.dataset.tab!);
});
