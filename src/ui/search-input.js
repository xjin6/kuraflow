// Search may replace its own input. Never do that while an IME owns the field.
export function createSearchInput({root = document, ids, onSearch, delay = 180}) {
  const fields = new Set(ids), composing = new WeakSet();
  const clock = root.defaultView;
  let timer;
  function cancel() { clock.clearTimeout(timer); }
  function schedule(field) {
    cancel();
    timer = clock.setTimeout(() => {
      if (!field.isConnected || composing.has(field)) return;
      const focused = root.activeElement === field;
      const start = field.selectionStart, end = field.selectionEnd, direction = field.selectionDirection;
      onSearch(field.value, field.id);
      const next = root.getElementById(field.id);
      if (focused && next) {
        next.focus({preventScroll:true});
        if (start !== null) next.setSelectionRange(start, end, direction);
      }
    }, delay);
  }
  function handleInput(event) {
    const field = event.target;
    if (!fields.has(field.id)) return false;
    cancel();
    if (!event.isComposing && !composing.has(field)) schedule(field);
    return true;
  }
  function start(event) {
    // Also cancel a prior search if composition begins in a different field.
    cancel();
    composing.add(event.target);
  }
  function end(event) {
    composing.delete(event.target);
    if (fields.has(event.target.id)) schedule(event.target);
  }
  root.addEventListener('compositionstart', start);
  root.addEventListener('compositionend', end);
  return {handleInput, cancel, destroy() {
    cancel();
    root.removeEventListener('compositionstart', start);
    root.removeEventListener('compositionend', end);
  }};
}
