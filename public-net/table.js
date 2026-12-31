import { handLayout } from './hand.js';
import { motion, selectedOrigins, lift, stopMotion, visibleTrick } from './motion.js';
// 交互只从服务端列出的候选动作中选取，牌力与输赢由引擎计算。
const $ = (id) => document.getElementById(id);
const symbols = { spade: '♠', heart: '♥', diamond: '♦', club: '♣' };
const suits = { spade: '黑桃', heart: '红桃', diamond: '方块', club: '梅花' };
const phases = { reveal: '亮牌', tribute: '退贡', bury: '埋底', trick: '打牌', round_end: '结算' };
const kinds = { single: '单张', throw: '甩牌', four_clear: '四清', true_kong: '真杠', fake_kong: '假杠' };
const tribute = { none: '无需进贡', single: '单进贡', double: '双进贡', triple: '三进贡' };
const rank = (c) => (c.suit === 'joker' ? (c.rank === 'big' ? '大王' : '小王') : c.rank);
const red = (c) => ['diamond', 'heart'].includes(c.suit) || c.rank === 'big';

export function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
export function avatar(i) {
  const face = el('span', 'avatar face' + (i % 6));
  face.setAttribute('aria-hidden', 'true');
  face.append(el('i', 'eyes'), el('i', 'mouth'));
  return face;
}
function mini(c) {
  return el(
    'span',
    'mini' + (red(c) ? ' red' : '') + (c.suit === 'joker' ? ' joker' : ''),
    rank(c) + (symbols[c.suit] || ''),
  );
}
function playCards(cards) {
  const row = el('div', 'pips');
  row.append(...cards.map(mini));
  return row;
}
function same(ids, picked) {
  return ids.length === picked.length && ids.every((id) => picked.includes(id));
}
// 四人结墩时统一移牌，六人每次出牌后即时移牌。
function cardsOnTable(g, i) {
  if (g.handAlreadyUpdated || !g.trick || g.trick.winnerSeat != null) return [];
  return g.trick.plays.find((p) => p.seat === i)?.cardIds ?? [];
}
function position(g, i) {
  const positions =
    g.mode === 'p6'
      ? ['self', 'left lower', 'left upper', 'top', 'right upper', 'right lower']
      : ['self', 'left', 'top', 'right'];
  return positions[(i - g.me + positions.length) % positions.length];
}
function markFan(node, c) {
  if (!c.fan) return;
  const label = c.fan === 'wu' ? '五番' : '三番';
  node.classList.add('fan-card');
  node.dataset.fan = c.fan;
  node.append(el('i', 'fan-mark', label));
  node.setAttribute('aria-label', node.getAttribute('aria-label') + '，' + label);
}
function compareCards(a, b) {
  const order = { spade: 1, diamond: 2, club: 3 };
  const group = (c) => (c.power >= 200 ? 0 : order[c.suit]);
  return group(a) - group(b) || b.power - a.power || a.id.localeCompare(b.id);
}
function pip(c) {
  const node = el('span', 'pip' + (red(c) ? ' red' : '') + (c.suit === 'joker' ? ' joker' : ''));
  node.dataset.id = c.id;
  node.setAttribute('aria-label', (suits[c.suit] || '') + rank(c));
  node.append(
    el('b', '', c.suit === 'joker' ? rank(c)[0] : rank(c)),
    el('span', '', symbols[c.suit] || '王'),
  );
  markFan(node, c);
  return node;
}
function names(g, i) {
  return i === g.me ? '你' : g.seats[i].nickname;
}
function phaseName(g) {
  return g.phase === 'tribute' && g.tributeState.step === 'give' ? '进贡' : phases[g.phase];
}
// The enlarged view uses the same public plays as the table.
function drawReview(g, tab, focusSeat) {
  const last = g.lastTrick,
    now = g.trick?.winnerSeat == null && g.trick?.plays.length ? g.trick : null;
  const pages = {
    Fan: g.reveals.length ? g.reveals : null,
    Now: now,
    Last: last,
    Bottom: g.bottom.length ? g.bottom : null,
  };
  if (!pages[tab]) tab = now ? 'Now' : last ? 'Last' : 'Bottom';
  for (const key of Object.keys(pages)) {
    const btn = $('review' + key);
    btn.disabled = !pages[key];
    btn.setAttribute('aria-pressed', String(key === tab));
  }
  const panel = $('readout');
  panel.replaceChildren();
  if (tab === 'Fan') {
    const groups = [...g.reveals].sort((a, b) =>
      Number(b.seat === focusSeat) - Number(a.seat === focusSeat));
    for (const r of groups) {
      const row = el('div', 'read-row'),
        who = el('div', 'reader'),
        cards = el('div', 'read-cards');
      who.append(
        el('strong', '', names(g, r.seat)),
        el('small', '', (r.extra ? '补亮 · ' : '') + (r.level === 'wu' ? '五番' : '三番')),
      );
      row.dataset.seat = r.seat;
      if (r.seat === focusSeat) row.classList.add('fan-focus');
      who.append(el('small', 'fan-left', '剩 ' + r.remainingIds.length + ' 张'));
      for (const c of r.cards) {
        const card = pip(c);
        if (!r.remainingIds.includes(c.id)) {
          const status = g.bottom.some(b => b.id === c.id) ? '已埋' : '已出';
          card.classList.add('fan-spent');
          card.querySelector('.fan-mark').textContent = status;
          card.setAttribute('aria-label', card.getAttribute('aria-label') + '，' + status);
        }
        cards.append(card);
      }
      row.append(who, cards);
      panel.append(row);
    }
  } else if (tab === 'Bottom') {
    const row = el('div', 'read-cards');
    row.append(...g.bottom.map(pip));
    panel.append(el('p', 'review-line', '公开底牌 · ' + g.bottom.length + ' 张'), row);
  } else {
    const t = pages[tab];
    const sum = t.plays.reduce((v, p) => v + p.cards.reduce((a, c) => a + c.points, 0), 0);
    panel.append(
      el(
        'p',
        'review-line',
        kinds[t.dimension] +
          ' · ' +
          (tab === 'Now' ? '桌面 ' + sum + ' 分' : names(g, t.winnerSeat) + ' 收墩 +' + t.pointsWon),
      ),
    );
    for (const [j, p] of t.plays.entries()) {
      const row = el('div', 'read-row');
      const who = el('div', 'reader');
      who.append(
        el('strong', '', names(g, p.seat)),
        el('small', '', p.seat === t.winnerSeat ? '收墩' : j === 0 ? '领出' : '第 ' + (j + 1) + ' 家'),
      );
      if (p.kong && p.kong.dimension !== 'four_clear')
        who.append(el('small', '', kinds[p.kong.dimension] + ' ' + p.kong.rank));
      const group = el('div', 'read-cards');
      group.append(...p.cards.map(pip));
      if (p.seat === t.winnerSeat) row.classList.add('winner');
      row.append(who, group);
      panel.append(row);
    }
  }
  return tab;
}
// 按剩余张数折叠，不把拆开的三张仍算作一整组。
function seatPortrait(g, i) {
  const cards = g.reveals.filter(r => r.seat === i)
    .flatMap(r => r.cards.filter(c => r.remainingIds.includes(c.id)));
  if (!cards.length) return avatar(i);

  const button = el('button', 'seat-fans');
  button.type = 'button';
  button.dataset.seat = i;
  button.setAttribute('aria-haspopup', 'dialog');
  const strip = el('span', 'fan-strip');
  const levels = ['san', 'wu'].filter(level => cards.some(c => c.fan === level));
  const labels = [];
  for (const level of levels) {
    const remaining = cards.filter(c => c.fan === level);
    const name = level === 'wu' ? '五番' : '三番';
    const count = remaining.length;
    const group = el('span', 'fan-group');
    group.dataset.fan = level;
    group.dataset.count = count;
    labels.push(name + '剩' + count + '张');
    if (levels.length === 1 && count <= 3) {
      for (const card of remaining) {
        const face = mini(card);
        face.dataset.id = card.id;
        group.append(face);
      }
    } else {
      group.classList.add('fan-total');
      group.textContent = levels.length === 1
        ? name + ' ' + count + '张'
        : (level === 'wu' ? '5' : '3') + '×' + count;
    }
    strip.append(group);
  }
  button.setAttribute('aria-label', names(g, i) + '，' + labels.join('，') + '，查看亮牌');
  button.append(avatar(i), strip);
  return button;
}

function seatView(g, seat) {
  const i = seat.seatId,
    pos = position(g, i);
  const turn = !g.paused && !['reveal', 'round_end'].includes(g.phase) && g.currentSeat === i;
  const div = el('div', 'place ' + pos + (turn ? ' active' : '') + (seat.connected ? '' : ' offline'));
  div.dataset.seat = i;
  div.classList.add(i % 2 === g.me % 2 ? 'ally' : 'rival');
  const who = el('strong', 'name', seat.nickname);
  const role = i === g.me ? '我' : i % 2 === g.me % 2 ? '队友' : '对手';
  const info = el('div', 'seat-info');
  const left = g.handCounts[i] - cardsOnTable(g, i).length;
  info.append(who, el('small', '', seat.connected ? role + ' · ' + left : '离线'));
  div.append(seatPortrait(g, i), info);
  if (i === g.dealerIndex) div.append(el('b', 'dealer', '庄'));
  if (turn) {
    const arrow = el('span', 'turn-arrow', '▼');
    arrow.setAttribute('aria-label', '当前行动');
    div.append(arrow);
  }
  if (g.phase === 'reveal' && g.revealDone[i]) who.textContent = '✓ ' + who.textContent;
  return div;
}

function drawTable(g) {
  const name = (i) => (i === g.me ? '你' : g.seats[i].nickname);
  const team = g.me % 2;
  $('ourScore').textContent = g.scores[team];
  $('theirScore').textContent = g.scores[1 - team];
  $('gRound').textContent = g.roundNo;
  $('gPhase').textContent = g.paused ? '暂停' : phaseName(g);
  $('opponents').replaceChildren(...g.seats.filter((s) => s.seatId !== g.me).map((s) => seatView(g, s)));
  $('mySeat').replaceChildren(seatView(g, g.seats[g.me]));
  const center = $('gCenter'),
    trick = visibleTrick(g);
  const won = trick?.winnerSeat != null;
  const active = trick?.plays.length > 0;
  center.replaceChildren();
  center.className = active ? 'layout' + (won ? ' won' : '') : 'intro';
  $('showPlays').hidden = !active && !g.bottom.length;
  $('trickKind').textContent = active
    ? (won ? '上墩 · ' : '') + (trick.throwFailed ? '甩败转单张' : kinds[trick.dimension])
    : g.seats.length + ' 人桌';
  if (active) {
    for (const [index, pl] of trick.plays.entries()) {
      const row = el('div', 'played ' + position(g, pl.seat));
      row.dataset.seat = pl.seat;
      if (index === 0) row.classList.add('led');
      row.setAttribute('aria-label', name(pl.seat) + '出牌');
      const compact = pl.cards.length > 4 && !['top', 'self'].includes(position(g, pl.seat));
      const max = compact ? 3 : pl.cards.length > 7 ? 6 : pl.cards.length;
      row.append(...pl.cards.slice(0, max).map(pip));
      if (pl.cards.length > max) row.append(el('span', 'pip more', '+' + (pl.cards.length - max)));
      row.style.setProperty('--group', row.childElementCount);
      center.append(row);
    }
    if (won) {
      const note = el('div', 'award');
      note.id = 'award';
      note.append(
        el('b', '', trick.pointsWon ? '+' + trick.pointsWon : '✓'),
        el('strong', '', name(trick.winnerSeat) + ' 收墩'),
        el('small', '', '点此回看'),
      );
      center.append(note);
    }
  } else {
    if (!g.reveals.length) center.append(el('div', 'crest', '♥'));

    if (g.phase === 'tribute') {
      const { pairs, pairIdx, step } = g.tributeState;
      const pair = pairs[pairIdx];
      center.append(el('strong', '', name(pair.giver) + ' 向 ' + name(pair.taker) + ' 进贡'));
      if (step === 'take' && g.lastGive?.card) center.append(mini(g.lastGive.card));
    } else if (g.phase === 'bury') center.append(el('strong', '', '庄家选 6 张底牌'));
    else if (g.phase === 'trick') center.append(el('strong', '', '庄家领出'));
    else
      center.append(
        el('strong', '', '亮牌 · ' + g.revealDone.filter(Boolean).length + ' / ' + g.seats.length),
      );
    if (g.phase !== 'reveal' && g.tributeOutcome) center.append(el('small', '', g.tributeOutcome));
    if (g.phase === 'reveal' && g.redealCount)
      center.append(el('small', '', '本副重发 · ' + tribute[g.tributePlan]));
  }
  $('bottomBar').hidden = !g.bottom.length;
  $('bottomBar').replaceChildren(el('small', '', '底牌'), playCards(g.bottom));
  const end = g.phase === 'round_end';
  $('table').hidden = end;
  $('result').hidden = !end;
  if (end) {
    const r = g.result;
    const win = (r.dealerStay ? g.dealerIndex % 2 : 1 - (g.dealerIndex % 2)) === team;
    $('result').replaceChildren(
      el('div', 'seal', win ? '胜' : '♥'),
      el('h1', '', win ? '我方获胜' : '对方获胜'),
      el('div', 'final-score', g.scores[team] + '  :  ' + g.scores[1 - team]),
      el('p', '', `闲家拿到 ${r.x} 分 · ${r.dealerStay ? '守庄成功' : '换庄'}`),
      el('p', '', `下一副由${name(r.newDealerIndex)}坐庄 · ${tribute[r.tribute]}`),
      el('button', 'text-btn replay', '回看最后一墩'),
    );
  }
}

export function tableController(send) {
  const layout = handLayout($('gHand'), $('lens'));
  let tab,
    focusSeat,
    custom = [],
    orderKey,
    organizing = false,
    moving = null;
  function remember(ids) {
    custom = ids;
    try {
      if (ids.length) sessionStorage.setItem(orderKey, JSON.stringify(ids));
      else sessionStorage.removeItem(orderKey);
    } catch {}
  }
  $('organize').onclick = () => {
    organizing = true;
    moving = null;
    picked = [];
    controls();
  };
  $('table').addEventListener('click', (event) => {
    const target = event.target.closest('.seat-fans');
    if (!target || !g) return;
    focusSeat = Number(target.dataset.seat);
    tab = drawReview(g, 'Fan', focusSeat);
    $('review').showModal();
    $('review').scrollTop = 0;
  });
  function openReview() {
    if (!g || $('showPlays').hidden) return;
    focusSeat = undefined;
    tab = drawReview(g, null);
    $('review').showModal();
    $('review').scrollTop = 0;
  }
  $('showPlays').onclick = $('gCenter').onclick = openReview;
  $('closeReview').onclick = () => $('review').close();
  for (const key of ['Now', 'Last', 'Bottom', 'Fan'])
    $('review' + key).onclick = () => {
      tab = drawReview(g, key, focusSeat);
    };

  let g,
    picked = [],
    hintIndex = 0;
  function render(snapshot, resume) {
    const old = g,
      origins = selectedOrigins();
    if (old && old.deal !== snapshot.deal) $('review').close();
    const key = [
      'hx.order',
      snapshot.roomId,
      snapshot.seats[snapshot.me].userId,
      snapshot.roundNo,
      snapshot.redealCount,
    ].join('.');
    if (key !== orderKey) {
      if (orderKey) remember([]);
      orderKey = key;
      custom = [];
      organizing = false;
      moving = null;
      try {
        const data = JSON.parse(sessionStorage.getItem(key));
        if (Array.isArray(data)) custom = data;
      } catch {}
    }
    if (snapshot.paused || snapshot.phase === 'round_end') organizing = false;
    // 别人出牌时保留预选。本人一旦打出其中任意一张，整次选择结束，包括甩败收回的牌。
    const keep = old?.phase === 'trick' && snapshot.phase === 'trick' &&
      old.roomId === snapshot.roomId && old.deal === snapshot.deal && old.me === snapshot.me;
    g = snapshot;
    const played = new Set(cardsOnTable(g, g.me));
    if (!keep || picked.some(id => played.has(id) || !g.myHand.some(c => c.id === id))) {
      picked = [];
    }
    hintIndex = 0;
    drawTable(g);
    controls();
    if (g.phase === 'round_end') $('result').querySelector('.replay').onclick = openReview;
    if ($('review').open) tab = drawReview(g, tab, focusSeat);
    motion(old, g, origins, resume);
  }
  function clear() {
    layout.cancel();
    stopMotion();
    $('review').close();
    $('readout').replaceChildren();
    if (orderKey) remember([]);
    g = null;
    organizing = false;
    moving = null;
    orderKey = null;
    custom = [];
    focusSeat = undefined;
    picked = [];
    for (const id of ['gHand', 'gCenter', 'gButtons', 'mySeat', 'opponents', 'bottomBar', 'result'])
      $(id).replaceChildren();
  }
  function action(id, label, fn, primary = false, disabled = false) {
    const b = el('button', primary ? 'primary' : '', label);
    b.id = id;
    b.disabled = disabled;
    b.onclick = fn;
    $('gButtons').append(b);
  }
  function revealActions(extra) {
    const opts = g.revealOptions;
    const prefix = extra ? 'extra' : 'reveal';
    const verb = extra ? '补' : '亮';
    const submit = (groups) => send('reveal', {
      cardIds: groups.flatMap((opt) => opt.cardIds), deal: g.deal, extra,
    });
    for (const opt of opts) {
      if (opt.groups) {
        action(prefix + 'All', verb + '全部' + opt.groups.length + '组', () => submit([opt]), !extra);
      } else {
        const name = opt.level === 'san' ? '三番' : '五番';
        action(prefix + opt.level, verb + name, () => submit([opt]), !extra);
      }
    }
  }
  function revealMessage() {
    const groups = g.revealOptions[0]?.groups;
    if (!groups) return '';
    const counts = ['san', 'wu'].map((level) => {
      const n = groups.filter((o) => o.level === level).length;
      return n ? (level === 'san' ? '三番' : '五番') + ' × ' + n : '';
    });
    return counts.filter(Boolean).join(' · ');
  }
  function controls() {
    const phase = g.phase,
      mine = !g.paused && (phase === 'reveal' ? !g.revealDone[g.me] : g.currentSeat === g.me);
    const hints = g.playHints,
      plays = g.legalPlays;
    const bury = mine && phase === 'bury',
      take = mine && phase === 'tribute';
    const play = mine && phase === 'trick';
    const preview = !mine && !g.paused && phase === 'trick';
    const max = bury ? 6 : take ? 1 : hints?.count || g.myHand.length;
    const leading = play && hints?.dimension === 'lead';
    const suit = (c) => (c.power >= 200 ? 'main' : c.suit);
    const selectedSuits = new Set(g.myHand.filter((c) => picked.includes(c.id)).map(suit));
    const canThrow = leading && picked.length >= 2 && selectedSuits.size === 1;
    // 完整杠、四清优先。普通甩牌只校验同门，牌力在确认后由服务端判断。
    const chosen = plays.find((p) => same(p.cardIds, picked)) ||
      (canThrow ? { cardIds: picked, dimension: 'throw' } : null);
    const shortcuts = play ? g.kongPlays : [];
    const options = plays.filter((p) => picked.every((id) => p.cardIds.includes(id)));
    function canPick(c) {
      if (organizing || preview) return true;
      if (g.paused) return false;
      if (picked.includes(c.id)) return true;
      if (bury) return c.points === 0 && picked.length < 6;
      if (take) return g.takeOptions.includes(c.id);
      if (leading && selectedSuits.size === 1 && selectedSuits.has(suit(c))) return true;
      if (play) return (max === 1 ? plays : options).some((p) => p.cardIds.includes(c.id));
      return false;
    }
    function toggle(id) {
      if (organizing) {
        if (moving === null) moving = id;
        else {
          const ids = cards.map((c) => c.id);
          const from = ids.indexOf(moving),
            to = ids.indexOf(id);
          if (from >= 0 && to >= 0 && from !== to) {
            ids.splice(from, 1);
            ids.splice(to, 0, moving);
            remember(ids);
          }
          moving = null;
        }
        controls();
        return;
      }
      if (picked.includes(id)) picked = picked.filter((c) => c !== id);
      else picked = !preview && max === 1 ? [id] : [...picked, id];
      controls();
      const target = hand.querySelector('[data-card="' + CSS.escape(id) + '"]');
      target.focus({ preventScroll: true });
      lift(target, picked.includes(id));
    }
    const hand = $('gHand');
    const onTable = cardsOnTable(g, g.me);
    const cards = g.myHand.filter((c) => !onTable.includes(c.id)).sort(compareCards);
    const index = new Map(custom.map((id, i) => [id, i]));
    if (custom.length) cards.sort((a, b) => (index.get(a.id) ?? 999) - (index.get(b.id) ?? 999));
    $('organize').hidden = organizing || g.paused || cards.length < 2 || phase === 'round_end';
    $('gameView').dataset.rows = Math.ceil(cards.length / 6);
    hand.replaceChildren(
      ...cards.map((c) => {
        const selected = organizing ? moving === c.id : picked.includes(c.id);
        const b = el(
          'button',
          'playing-card' + (red(c) ? ' red' : '') + (c.suit === 'joker' ? ' joker' : ''),
        );
        b.dataset.card = c.id;
        b.dataset.rank = c.rank;
        b.dataset.suit = symbols[c.suit] || '★';
        b.setAttribute('aria-pressed', String(selected));
        b.setAttribute(
          'aria-label',
          (suits[c.suit] || '') + rank(c) + (c.points ? '，' + c.points + ' 分' : ''),
        );
        b.append(el('b', 'rank', rank(c)), el('span', 'suit', symbols[c.suit] || '★'));
        if (c.points) b.append(el('span', 'points', c.points));
        markFan(b, c);
        b.disabled = !canPick(c);
        if ((bury || take || play) && b.disabled) b.classList.add('dim');
        b.onclick = () => toggle(c.id);
        return b;
      }),
    );
    hand.hidden = !cards.length;
    layout.arrange();
    $('gButtons').replaceChildren();
    let msg = '';
    const count = $('count');
    count.textContent = '';
    const current = g.seats[g.currentSeat];
    if (organizing) {
      $('gMsg').textContent = moving === null ? '先点要移动的牌' : '再点要放到的位置';
      action('autoOrder', '恢复默认', () => {
        remember([]);
        moving = null;
        controls();
      });
      action(
        'doneOrder',
        '完成理牌',
        () => {
          organizing = false;
          moving = null;
          controls();
        },
        true,
      );
      return;
    }
    if (phase === 'round_end') {
      action('nextRound', '下一副', () => send('next_round'), true);
    } else if (g.paused) {
      msg = (g.seats.find((s) => !s.connected)?.nickname || '牌友') + ' 已离线，等待重连';
      $('gButtons').append(el('div', 'wait', '牌局已暂停'));
    } else if (phase === 'reveal' && !mine) {
      msg = '已提交 · 等待其他玩家';
      $('gButtons').append(
        el('div', 'wait', '还有 ' + g.revealDone.filter((d) => !d).length + ' 人未提交'),
      );
    } else if (preview) {
      msg = '等待 ' + current.nickname + ' · 可提前选牌';
      count.textContent = picked.length ? '预选 ' + picked.length + ' 张' : '';
      action('clearPick', '清空', () => { picked = []; controls(); }, false, !picked.length);
      action('confirmAction', '未轮到你', () => {}, true, true);
    } else if (!mine) {
      msg = current.connected
        ? `等待 ${current.nickname} ${phaseName(g)}`
        : `${current.nickname} 已离线，等待重连`;
      $('gButtons').append(el('div', 'wait', current.connected ? '轮到其他玩家' : '牌局等待中'));
    } else if (phase === 'reveal') {
      msg = revealMessage() || (g.revealOptions.length ? '同时亮牌 · 请选择' : '没有可亮的三番或五番');
      action(
        'skipReveal',
        '不亮，跳过',
        () => send('reveal', { cardIds: null, deal: g.deal }),
        !g.revealOptions.length,
      );
      revealActions(false);
    } else {
      const valid = play ? !!chosen : picked.length === max;
      if (bury) msg = revealMessage() || (g.revealOptions.length ? '已拿底 · 可先补亮' : '已拿底 · 选 6 张无分牌');
      if (take) msg = '已自动进贡 · 选一张牌退贡';
      if (play)
        msg =
          hints?.dimension === 'lead'
            ? '轮到你领出'
            : hints?.dimension === 'four_clear'
              ? '跟四清 · 分牌优先，无分可用整杠'
              : '请跟 ' + max + ' 张 · ' + kinds[hints?.dimension];
      if (play && ['true_kong', 'fake_kong'].includes(hints?.dimension)) {
        const first = hints.dimension === 'true_kong' ? '主' : '副';
        const kong = shortcuts.find((x) => same(x.cardIds, picked));
        msg = kong ? '已选' + kong.label + ' · 确认后出牌'
          : chosen ? '垫 4 张 · ' + first + '牌优先'
          : '可跟真杠或假杠 · 垫牌先' + first;
      }
      if (play && chosen && hints?.dimension === 'lead')
        msg = chosen.dimension === 'throw'
          ? '甩牌失败将单出所选最小牌'
          : '已选' + kinds[chosen.dimension] + ' · 确认后出牌';
      if (leading && picked.length > 1 && !chosen) msg = '请选齐四张组成杠或四清';
      if (play && picked.length && !chosen && !options.length) {
        const reason = hints.dimension === 'true_kong' ? '垫牌先主'
          : hints.dimension === 'fake_kong' ? '垫牌先副'
          : hints.dimension === 'lead' ? '请选择同门或整杠' : '请跟 ' + max + ' 张';
        msg = '请调整预选 · ' + reason;
      }
      count.textContent = `已选 ${picked.length}${play && !hints?.count ? '' : ' / ' + max}`;
      action(
        'clearPick',
        '清空',
        () => {
          picked = [];
          controls();
        },
        false,
        !picked.length,
      );
      if (bury && g.revealOptions.length) revealActions(true);
      if (play && plays.length) {
        const list = [
          ...shortcuts,
          ...plays.filter((p) => !shortcuts.some((x) => same(x.cardIds, p.cardIds))),
        ];
        const label = hintIndex < shortcuts.length ? shortcuts[hintIndex].label : '提示';
        action('suggest', label, () => {
          picked = list[hintIndex].cardIds.slice();
          hintIndex = (hintIndex + 1) % list.length;
          controls();
        });
      }
      const caption = play
        ? chosen
          ? '出牌 · ' + chosen.cardIds.length + ' 张'
          : '出牌'
        : bury
          ? '确认埋底'
          : '确认退贡';
      action(
        'confirmAction',
        caption,
        () => {
          if (take) send('tribute_take', { cardId: picked[0] });
          else send(bury ? 'bury' : 'play', { cardIds: [...picked] });
        },
        true,
        !valid,
      );
    }
    if (!picked.length && !g.paused && phase === 'trick' && g.trick?.throwFailed && g.trick.plays.length === 1) {
      const c = g.trick.plays[0].cards[0];
      msg = '甩牌失败 · 单出 ' + (symbols[c.suit] || '') + rank(c) + (mine ? ' · 跟 1 张' : '');
    }
    $('gMsg').textContent = msg;
  }
  return { render, clear, stop: stopMotion, arrange: layout.arrange };
}
