/**
 * Foundry's right sidebar animates when it collapses or expands, and its `collapseSidebar` hook fires as that starts,
 * so anything measured on the hook sees the old width. `watchSidebar` calls back whenever the sidebar's size changes:
 * through the transition (ResizeObserver), at its end (transitionend), and a few times after the hook in case neither
 * fires. Callbacks are coalesced to one per frame.
 */
export function watchSidebar(callback) {
  let frame = 0;
  const run = () => {
    window.cancelAnimationFrame(frame);
    frame = window.requestAnimationFrame(() => callback());
  };
  const attach = () => {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar) return;
    if (globalThis.ResizeObserver) {
      const observer = new ResizeObserver(run);
      observer.observe(sidebar);
      const content = document.getElementById("sidebar-content");
      if (content) observer.observe(content);
    }
    sidebar.addEventListener("transitionend", run);
  };
  if (game.ready) attach();
  else Hooks.once("ready", attach);
  for (const hook of ["collapseSidebar", "changeSidebarTab"]) {
    Hooks.on(hook, () => {
      run();
      for (const delay of [160, 360, 640]) window.setTimeout(run, delay);
    });
  }
}
