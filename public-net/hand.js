// Only the paper overlaps. Button boundaries are the exposed, readable columns.
export function handLayout(hand, lens) {
  let width = 0;
  let active;
  let ignoreTap = false;
  const stacked = () => document.documentElement.dataset.layout === 'stack';

  function arrange() {
    cancel();
    const cards = [...hand.querySelectorAll('.playing-card')];
    width = hand.clientWidth;
    if (!stacked() || !width || !cards.length) {
      hand.replaceChildren(...cards);
      delete hand.dataset.lines;
      return;
    }
    // On a 390px phone twelve fit across. Split into balanced rows if the next
    // corner would be too narrow to tell two adjacent tens apart.
    const paper = Math.min(76, Math.max(52, width * 0.155));
    const minimum = width >= 350 ? 27 : 25.5;
    const capacity = Math.min(14, Math.max(1, 1 + Math.floor((width - paper) / minimum)));
    const lines = Math.ceil(cards.length / capacity);
    hand.dataset.lines = lines;
    let start = 0;
    const rows = [];
    for (let i = 0; i < lines; i++) {
      const count = Math.ceil((cards.length - start) / (lines - i));
      const step = Math.min(paper - 5, (width - paper) / Math.max(1, count - 1));
      const row = document.createElement('div');
      row.className = 'hand-row';
      row.style.setProperty('--step', Math.floor(step * 100) / 100 + 'px');
      row.style.setProperty('--paper-width', Math.floor(paper) + 'px');
      row.append(...cards.slice(start, start + count));
      rows.push(row);
      start += count;
    }
    hand.replaceChildren(...rows);
  }
  const observer = new ResizeObserver(() => {
    if (hand.clientWidth !== width) arrange();
  });
  observer.observe(hand);

  function cancel() {
    if (active) clearTimeout(active.timer);
    active = null;
    lens.hidden = true;
    lens.replaceChildren();
  }
  function inspect(x, y) {
    if (!active) return;
    active.inspecting = true;
    const card = document.elementFromPoint(x, y)?.closest('.playing-card');
    if (!card || !hand.contains(card)) {
      lens.hidden = true;
      return;
    }
    const rect = card.getBoundingClientRect();
    lens.className = card.classList.contains('red') ? 'red' : '';
    lens.replaceChildren(...[...card.children].map((n) => n.cloneNode(true)));
    lens.hidden = false;
    const half = lens.offsetWidth / 2;
    lens.style.left =
      Math.min(innerWidth - half - 6, Math.max(half + 6, rect.left + rect.width / 2)) + 'px';
    lens.style.top = Math.max(4, rect.top - lens.offsetHeight - 12) + 'px';
  }
  hand.addEventListener('contextmenu', (e) => {
    if (stacked()) e.preventDefault();
  });
  hand.addEventListener('pointerdown', (e) => {
    if (!stacked() || !e.isPrimary || e.button !== 0 || !e.target.closest('.playing-card')) return;
    cancel();
    ignoreTap = false;
    active = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      timer: setTimeout(() => inspect(e.clientX, e.clientY), 260),
    };
  });
  window.addEventListener('pointermove', (e) => {
    if (!active || active.id !== e.pointerId) return;
    if (active.inspecting || Math.hypot(e.clientX - active.x, e.clientY - active.y) > 9) {
      clearTimeout(active.timer);
      inspect(e.clientX, e.clientY);
    }
  });
  window.addEventListener(
    'pointerup',
    (e) => {
      if (active?.id !== e.pointerId) return;
      ignoreTap = !!active.inspecting;
      cancel();
    },
    true,
  );
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', cancel);
  hand.addEventListener(
    'click',
    (e) => {
      // A long press previews only. Keyboard and accessibility clicks still work.
      if (stacked() && ignoreTap && e.detail > 0) {
        e.stopImmediatePropagation();
        e.preventDefault();
        ignoreTap = false;
      }
    },
    true,
  );
  return { arrange, cancel };
}
