// Pure, DOM-free helpers shared by the browser client and Node tests.
// This module intentionally does not import or duplicate the rules engine.

export const MIN_CARD_STEP = 44;
export const MAX_CARD_GAP = 8;
export const TOAST_MS = 2000;
export const PLAY_TURN_SECONDS = 15;
export const SUIT_SYMBOLS = Object.freeze({
  spade: '♠',
  heart: '♥',
  club: '♣',
  diamond: '♦',
});

const SIDE_SUIT_ORDER = Object.freeze({ spade: 0, diamond: 1, club: 2 });

export function cardLabel(card) {
  if (!card) return '?';
  if (card.suit === 'joker') {
    if (card.rank === 'big') return '大王';
    if (card.rank === 'small') return '小王';
    return '王';
  }
  return (SUIT_SYMBOLS[card.suit] || '') + (card.rank || '');
}

// Returns the horizontal distance between adjacent cards. The caller may
// render that distance as a negative overlap via CSS; keeping the calculation
// here makes the 44px touch-width rule independently testable.
export function handLayout({ count = 0, containerWidth = 0, cardWidth = 0, orientation = 'portrait' } = {}) {
  const total = Math.max(0, Math.floor(Number(count) || 0));
  const width = Math.max(0, Number(containerWidth) || 0);
  const card = Math.max(0, Number(cardWidth) || 0);
  if (!total) return { rows: 1, perRow: 0, step: 0 };

  const usable = Math.max(0, width - card);
  const singleStep = total > 1 ? usable / (total - 1) : 0;
  let rows = 1;

  if (orientation === 'portrait') {
    // Portrait hands of 13-23 cards are capped at two rows. Smaller hands may
    // still fold when a single row would expose less than 44px per card.
    if (total >= 13 || (total > 1 && singleStep < MIN_CARD_STEP)) rows = 2;
  } else if (total > 1 && singleStep < MIN_CARD_STEP) {
    rows = 2;
  }

  const perRow = Math.ceil(total / rows);
  const packedStep = card + MAX_CARD_GAP;
  const step = perRow > 1 ? Math.min(usable / (perRow - 1), packedStep) : 0;
  return { rows, perRow, step };
}

export function remainingPlayTurnSeconds(startedAt, now = Date.now(), seconds = PLAY_TURN_SECONDS) {
  if (startedAt == null || !Number.isFinite(Number(startedAt))) return seconds;
  const elapsed = Math.floor((Number(now) - Number(startedAt)) / 1000);
  return Math.max(0, seconds - elapsed);
}

export function playCountdownExpiresAsPromptOnly() {
  return true;
}

export function playTurnKey(game) {
  if (!game || game.phase !== 'trick' || game.currentSeat == null) return '';
  const plays = Array.isArray(game.trick?.plays) ? game.trick.plays.length : 0;
  return `${game.roundNo}:${game.currentSeat}:${game.trick?.leaderSeat ?? ''}:${plays}`;
}

export function bottomAutoOpenKey(game) {
  const bottom = Array.isArray(game?.bottom) ? game.bottom : [];
  if (!bottom.length) return '';
  if (game.phase !== 'trick' && game.phase !== 'round_end') return '';
  return `${game.roundNo}:${bottom.map((card) => card.id).join(',')}`;
}

export function shouldAutoOpenBottom(game, alreadyShownKey = '') {
  const key = bottomAutoOpenKey(game);
  return Boolean(key) && key !== alreadyShownKey;
}

export function sameIdSet(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  const left = a.map(String).sort();
  const right = b.map(String).sort();
  return left.every((id, index) => id === right[index]);
}

export function playErrorToastText({ code = '', message = '' } = {}) {
  const text = typeof message === 'string' ? message.trim() : '';
  if (/[\u3400-\u9fff]/.test(text)) return text;
  const upperCode = String(code).toUpperCase();
  const upperText = text.toUpperCase();
  if ((upperCode === 'BAD_BURY' && /BURY_NO_POINTS/.test(upperText)) || upperText === 'BURY_NO_POINTS') {
    return '埋底不能包含分牌，请重新选择';
  }
  if (upperCode === 'BAD_PLAY' || /FAILED_THROW_UNRESOLVED|ILLEGAL_RESPONSE|BAD_LEAD|THROW_NOT_TOP|CARD_NOT_IN_HAND/.test(upperText)) {
    return '请重新选择要出的牌';
  }
  return text || '操作未完成';
}

export function isPointCard(card) {
  if (!card) return false;
  if (Number(card.points) > 0) return true;
  return card.rank === '5' || card.rank === '10' || card.rank === 'K';
}

export function isGamePaused(game) {
  return /已离线|等待重连/.test(game?.message || '');
}

export function isHandCardClickable(card, game) {
  if (!card || !game || isGamePaused(game)) return false;
  const takeTurn = game.phase === 'tribute' && game.tributeState?.step === 'take' && game.currentSeat === game.me;
  const buryTurn = game.phase === 'bury' && game.currentSeat === game.me;
  const playTurn = game.phase === 'trick' && game.currentSeat === game.me;
  if (takeTurn) return (game.takeOptions || []).map(String).includes(String(card.id));
  if (buryTurn) return !isPointCard(card);
  if (playTurn) {
    const allowed = new Set((game.legalPlays || []).flatMap((play) => play.cardIds || []).map(String));
    return allowed.has(String(card.id));
  }
  return false;
}

export function isHandCardDimmed(card, game) {
  if (!card || !game) return false;
  const takeTurn = game.phase === 'tribute' && game.tributeState?.step === 'take' && game.currentSeat === game.me;
  const buryTurn = game.phase === 'bury' && game.currentSeat === game.me;
  const playTurn = game.phase === 'trick' && game.currentSeat === game.me;
  if (takeTurn) return !(game.takeOptions || []).map(String).includes(String(card.id));
  if (buryTurn) return isPointCard(card);
  if (playTurn) {
    const allowed = new Set((game.legalPlays || []).flatMap((play) => play.cardIds || []).map(String));
    return !allowed.has(String(card.id));
  }
  return false;
}

export function seatTeamLabel(seatIndex, dealerIndex) {
  const seat = Math.trunc(Number(seatIndex));
  const dealer = Math.trunc(Number(dealerIndex));
  if (!Number.isFinite(seat) || !Number.isFinite(dealer)) return '';
  return seat % 2 === dealer % 2 ? '庄家方' : '闲家方';
}

export function hasAutoBurySnapshot(game) {
  if (!game) return false;
  if (game.buriedBy === 'auto') return true;
  const value = game.autoBury;
  if (Array.isArray(value)) return value.length > 0;
  if (value && typeof value === 'object') return Object.keys(value).length > 0;
  return value === true || (typeof value === 'string' && value.trim().length > 0);
}

export function matchLegalPlay(selectedIds, legalPlays) {
  if (!Array.isArray(selectedIds) || !Array.isArray(legalPlays)) return null;
  return legalPlays.find((play) => sameIdSet(selectedIds, play.cardIds)) || null;
}

export function recommendedPlay({ legalPlays = [], kongPlays = [], playHints = null } = {}) {
  if (Array.isArray(kongPlays) && kongPlays.length) return kongPlays[0].cardIds.slice();
  if (playHints && playHints.auto && Array.isArray(playHints.allowed) && playHints.allowed.length) {
    return playHints.allowed.slice();
  }
  if (Array.isArray(legalPlays) && legalPlays.length) return legalPlays[0].cardIds.slice();
  if (playHints && Array.isArray(playHints.allowed) && playHints.allowed.length === 1) {
    return playHints.allowed.slice();
  }
  return [];
}

export function autoFourClearPlay({ trick = null, playHints = null, legalPlays = [] } = {}) {
  if (trick?.dimension !== 'four_clear' || playHints?.auto !== true) return null;
  if (!Array.isArray(legalPlays) || legalPlays.length !== 1) return null;
  const legalIds = legalPlays[0]?.cardIds;
  if (!Array.isArray(legalIds) || legalIds.length === 0) return null;
  const allowed = Array.isArray(playHints.allowed) ? playHints.allowed : legalIds;
  const cardIds = sameIdSet(allowed, legalIds) ? allowed : legalIds;
  return { cardIds: cardIds.map(String) };
}

export function dimensionLabel(dimension) {
  return ({
    single: '单张',
    throw: '甩牌',
    fake_kong: '假杠',
    true_kong: '真杠',
    four_clear: '四清',
  })[dimension] || '出牌';
}

export function isConstCard(card) {
  if (!card) return false;
  if (card.suit === 'joker') return true;
  if (card.suit === 'diamond' && card.rank === '5') return true;
  if (card.suit === 'spade' && card.rank === 'Q') return true;
  return card.rank === 'J' || card.rank === '2';
}

export function isTrumpCard(card, revealedIds = new Set()) {
  if (!card) return false;
  return isConstCard(card) || card.suit === 'heart' || revealedIds.has(card.id);
}

export function revealedPowerMap(revealed = []) {
  return new Map((revealed || []).filter(Boolean).map((item) => [item.id, item.power]));
}

// Display ordering only: trumps first, then side suits in the visual order
// used by the prototype. Legal play decisions remain server-owned.
export function sortHandForDisplay(cards, revealed = []) {
  const powers = revealedPowerMap(revealed);
  const revealedIds = new Set(powers.keys());
  const powerOf = (card) => powers.get(card.id) ?? card.power ?? 0;
  return (cards || []).slice().sort((a, b) => {
    const aTrump = isTrumpCard(a, revealedIds);
    const bTrump = isTrumpCard(b, revealedIds);
    if (aTrump !== bTrump) return aTrump ? -1 : 1;
    if (aTrump) return powerOf(b) - powerOf(a) || String(a.id).localeCompare(String(b.id));
    const aSuit = SIDE_SUIT_ORDER[a.suit] ?? 9;
    const bSuit = SIDE_SUIT_ORDER[b.suit] ?? 9;
    if (aSuit !== bSuit) return aSuit - bSuit;
    return powerOf(b) - powerOf(a) || String(a.id).localeCompare(String(b.id));
  });
}

export function uniqueCardIds(plays = []) {
  return [...new Set((plays || []).flatMap((play) => play.cardIds || []).map(String))];
}
