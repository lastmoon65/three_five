// Animations are projections of confirmed snapshots. No animation may advance game state.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const enabled = () =>
  !reduced.matches && document.documentElement.dataset.motion !== 'off' && !!Element.prototype.animate;
const $ = (s) => document.querySelector(s);
const all = (s) => [...document.querySelectorAll(s)];
const speed = () => (document.documentElement.dataset.motion === 'slow' ? 1.45 : 1);
const center = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};
const moving = new Set();
export function stopMotion() {
  for (const a of moving) a.cancel();
  moving.clear();
}
reduced.addEventListener?.('change', stopMotion);
// A flight measured in the old orientation can put cards outside the new viewport.
window.addEventListener('resize', stopMotion);
function animate(node, id, frames, duration, delay = 0, fill = 'backwards') {
  const anim = node.animate(frames, {
    id,
    duration: duration * speed(),
    delay: delay * speed(),
    fill,
    easing: 'cubic-bezier(.22,.68,.25,1)',
  });
  moving.add(anim);
  anim.onfinish = anim.oncancel = () => moving.delete(anim);
}
export function selectedOrigins() {
  return new Map(all('#gHand [aria-pressed="true"]').map((c) => [c.dataset.card, center(c)]));
}
function fly(node, origin, id, delay) {
  const end = center(node),
    x = origin.x - end.x,
    y = origin.y - end.y;
  animate(
    node,
    id,
    [
      { transform: `translate3d(${x}px,${y}px,0) scale(.85) rotate(${x < 0 ? -11 : 11}deg)`, opacity: 0 },
      { opacity: 1, offset: 0.13 },
      {
        transform: `translate3d(${x * 0.36}px,${y * 0.36 - 13}px,0) scale(1.09) rotate(3deg)`,
        offset: 0.56,
      },
      { transform: 'none', opacity: 1 },
    ],
    id === 'play' ? 320 : 265,
    delay,
  );
}
export function lift(node, selected) {
  if (!enabled()) return;
  const offset = node.closest('.hand-row') ? 8 : 5;
  animate(
    node,
    'select',
    selected
      ? [
          { transform: 'none' },
          { transform: 'translateY(-' + (offset + 2) + 'px)', offset: 0.72 },
          { transform: 'translateY(-' + offset + 'px)' },
        ]
      : [{ transform: 'translateY(-' + offset + 'px)' }, { transform: 'none' }],
    150,
  );
}
export const visibleTrick = (g) => (g?.trick?.plays.length ? g.trick : g?.lastTrick);
export function motion(old, g, origins, resume) {
  stopMotion();
  if (!enabled() || resume || g.paused) return;
  if (!old || old.roundNo !== g.roundNo || old.redealCount !== g.redealCount) {
    if (g.phase !== 'reveal') return;
    const origin = center($('#table'));
    all('#gHand .playing-card').forEach((n, i) => fly(n, origin, 'deal', i * 24));
    all('.place .avatar').forEach((n, i) =>
      animate(
        n,
        'seat',
        [{ transform: 'scale(.7)' }, { transform: 'scale(1.12)' }, { transform: 'none' }],
        310,
        i * 45,
      ),
    );
    return;
  }
  const trick = visibleTrick(g),
    previous = visibleTrick(old);
  if (!trick?.plays.length) return;
  const play = trick.plays.at(-1);
  // A connection update or restoring a tab should never replay an old card.
  if (previous?.plays.some((p) => p.cardIds[0] === play.cardIds[0])) return;
  if (g.phase === 'round_end') {
    animate(
      $('#result .seal'),
      'result',
      [
        { opacity: 0, transform: 'scale(1.7) rotate(18deg)' },
        { opacity: 1, transform: 'none' },
      ],
      350,
    );
    return;
  }
  const from = center($(`.place[data-seat="${play.seat}"]`));
  all(`.played[data-seat="${play.seat}"] .pip`).forEach((c, i) =>
    fly(c, origins.get(c.dataset.id) || from, 'play', i * 28),
  );
  if (trick.winnerSeat == null) return;
  const winner = $(`.place[data-seat="${trick.winnerSeat}"]`);
  const dest = center(winner);
  const delay = 1250;
  const banner = $('#award');
  animate(
    banner,
    'award',
    [
      { opacity: 0, transform: 'scale(.84)' },
      { opacity: 1, transform: 'none' },
    ],
    240,
    delay + 235,
  );
  for (const n of all('#gCenter .played')) {
    const start = center(n);
    animate(
      n,
      'collect',
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0.95, offset: 0.4 },
        {
          opacity: 0,
          transform: `translate3d(${dest.x - start.x}px,${dest.y - start.y}px,0) scale(.25) rotate(-7deg)`,
        },
      ],
      375,
      delay,
    );
  }
  animate(
    winner.querySelector('.seat-info'),
    'win',
    [{ transform: 'none' }, { transform: 'scale(1.16)' }, { transform: 'none' }],
    330,
    delay + 230,
  );
  if (trick.pointsWon)
    animate(
      $(trick.winnerSeat % 2 === g.me % 2 ? '#ourScore' : '#theirScore'),
      'score',
      [{ transform: 'scale(1.33)', color: '#db8631' }, { transform: 'none' }],
      450,
      340,
    );
}
