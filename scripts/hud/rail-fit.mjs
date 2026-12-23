/**
 * The rail's category tabs when the middle of the rail is too narrow for all of them (a large HUD size, a narrow
 * window, many tabs): the tabs that don't fit leave the row, last first, and a More button at the end of the row opens
 * a menu of them. The open tab always stays in the row.
 */

const MAIN_STRIP = ".ah-rail .ah-zone.m > .ah-rtabs:not(.end)";
const MENU = "ah-tabmenu";

/** Which of the tabs (indexes, in row order) to take out of the row so the rest and the More button fit in room. */
export function overflowTabs(widths, { room, gap = 0, more = 0, active = -1 } = {}) {
  const span = list => list.reduce((sum, width) => sum + width, 0) + Math.max(0, list.length - 1) * gap;
  if (span(widths) <= room) return [];
  const hidden = new Set();
  for (let index = widths.length - 1; index >= 0; index--) {
    if (index === active) continue;
    hidden.add(index);
    if (span([...widths.filter((_, i) => !hidden.has(i)), more]) <= room) break;
  }
  return [...hidden].sort((a, b) => a - b);
}

/** The strip's tabs in the order they're drawn: the layouts reorder them with CSS order. */
function orderedTabs(strip) {
  return [...strip.querySelectorAll(":scope > button[data-tab]")]
    .map((button, index) => ({ button, index, order: Number(getComputedStyle(button).order) || 0 }))
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .map(entry => entry.button);
}

/** The tabs drawn in the row, leaving out ones the layout hides. */
const rowTabs = strip => orderedTabs(strip).filter(button => button.offsetWidth > 0);

/** The tabs taken out of the row, in row order. */
const overTabs = strip => orderedTabs(strip).filter(button => button.classList.contains("ah-over"));

let openMenu = null;

/** Fit the tabs to the rail as it is drawn now; an open menu is rebuilt from the new row, or closed if nothing is left out. */
export function fitRailTabs(root) {
  const strip = root?.querySelector?.(MAIN_STRIP);
  if (!strip) return;
  const more = strip.querySelector(".ah-tabmore");
  for (const button of strip.querySelectorAll(":scope > button.ah-over")) button.classList.remove("ah-over");
  more?.classList.add("show");
  const moreWidth = more?.offsetWidth ?? 0;
  more?.classList.remove("show");
  const tabs = rowTabs(strip);
  const gap = Number.parseFloat(getComputedStyle(strip).columnGap) || 0;
  const hidden = overflowTabs(tabs.map(tab => tab.offsetWidth), {
    room: strip.clientWidth, gap, more: moreWidth, active: tabs.findIndex(tab => tab.classList.contains("on"))
  });
  for (const index of hidden) tabs[index].classList.add("ah-over");
  more?.classList.toggle("show", hidden.length > 0);
  if (!openMenu) return;
  if (hidden.length && more) buildMenu(root, more);
  else closeTabMenu();
}

/** The More button's menu: open it, or close it if it's open. */
export function toggleTabMenu(root, button) {
  if (openMenu?.menu?.isConnected) return closeTabMenu();
  closeTabMenu();
  buildMenu(root, button);
}

export function closeTabMenu() {
  const current = openMenu;
  openMenu = null;
  current?.stop();
  current?.menu?.remove();
  current?.button?.classList.remove("open");
  current?.button?.setAttribute("aria-expanded", "false");
}

/** A row per tab out of the row: its icon, its name and its count; a click opens the tab, the way its button would. */
function buildMenu(root, button) {
  const rail = button.closest(".ah-rail");
  const tabs = overTabs(button.parentElement);
  if (!rail || !tabs.length) return;
  openMenu?.stop();
  openMenu?.menu?.remove();
  const menu = document.createElement("div");
  menu.className = MENU;
  menu.setAttribute("role", "menu");
  for (const tab of tabs) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = `ah-tm-row${tab.classList.contains("empty") ? " empty" : ""}`;
    row.setAttribute("role", "menuitem");
    row.dataset.action = "setTab";
    row.dataset.tab = tab.dataset.tab;
    const icon = tab.querySelector(":scope > i");
    if (icon) row.append(icon.cloneNode(true));
    const label = document.createElement("span");
    label.textContent = tab.dataset.tooltip ?? tab.getAttribute("aria-label") ?? tab.dataset.tab;
    row.append(label);
    const count = tab.querySelector(":scope > b");
    if (count) row.append(count.cloneNode(true));
    menu.append(row);
  }
  rail.append(menu);
  // Above the More button, kept inside the rail.
  const scale = rail.getBoundingClientRect().width / Math.max(1, rail.offsetWidth) || 1;
  const left = (button.getBoundingClientRect().left - rail.getBoundingClientRect().left) / scale;
  menu.style.left = `${Math.max(0, Math.min(left, rail.offsetWidth - menu.offsetWidth))}px`;
  button.classList.add("open");
  button.setAttribute("aria-expanded", "true");

  const outside = event => {
    if (!menu.isConnected) return closeTabMenu();
    if (!menu.contains(event.target) && !button.contains(event.target) && !event.target.closest?.(".ah-tabmore")) closeTabMenu();
  };
  const escape = event => {
    if (event.key === "Escape") closeTabMenu();
  };
  // The click still reaches the HUD's own handler, which opens the tab.
  const picked = event => {
    if (event.target.closest?.(".ah-tm-row")) setTimeout(closeTabMenu, 0);
  };
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", escape, true);
  menu.addEventListener("click", picked);
  openMenu = {
    menu, button,
    stop: () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    }
  };
}
