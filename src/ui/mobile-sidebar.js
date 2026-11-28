// Keep the drawer node mounted so all portals share the same CSS transition.
export function setMobileSidebarOpen(root, open, {focus = false} = {}) {
  const shell = root.querySelector('.app-shell');
  if (!shell) return;
  shell.classList.toggle('mobile-open', Boolean(open));
  const sidebar = shell.querySelector('.sidebar');
  const trigger = shell.querySelector('.menu-button');
  if (sidebar) sidebar.id ||= 'portal-sidebar';
  if (trigger) {
    trigger.setAttribute('aria-expanded', String(Boolean(open)));
    if (sidebar) trigger.setAttribute('aria-controls', sidebar.id);
  }
  if (focus) {
    const target = open
      ? sidebar?.querySelector('.nav-item.active:not(:disabled)') || sidebar?.querySelector('button:not(:disabled), a[href]')
      : trigger;
    target?.focus({preventScroll:true});
  }
}
