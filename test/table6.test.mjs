import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game6 } from '../game/game6.mjs';
const names = ['甲', '乙', '丙', '丁', '戊', '己'];
test('六人跨副进贡按原庄起算，顺时针由上一副输方向赢家进贡', () => {
  for (let d = 0; d < 6; d++)
    for (const x of [79, 80, 119, 120, 159, 160, 200]) {
      const g = new Game6(names, () => 0.24);
      g.startRound();
      g.dealerIndex = d;
      g.scores = d % 2 ? [x, 200 - x] : [200 - x, x];
      g.finishRound();
      g.nextRound();
      for (let j = 0; j < 6; j++) g.reveal(null);
      const pairs = [0, 2, 4].map((i) => ({ giver: (i + d) % 6, taker: (i + d + 1) % 6 }));
      assert.deepEqual(g.tributeState?.pairs ?? [], pairs.slice(0, x >= 160 ? 3 : x >= 120 ? 1 : 0));
      assert.equal(g.dealerIndex, x >= 80 ? (d + 5) % 6 : d);
    }
});
test('六人四清无分允许整杠，手中有分必须先跟分', () => {
  const g = new Game6(names, () => 0.24);
  g.startRound();
  const ids = ['spade_A_0', 'heart_A_0', 'diamond_A_0', 'club_A_0'];
  g.hands[0] = [...ids, 'heart_9_0', 'heart_8_0', 'heart_7_0'].map((id) => g.cardById(id));
  const hasKong = () => g.fourClearCombos(0).some((group) => group.every((c) => ids.includes(c.id)));
  assert.ok(hasKong());
  g.hands[0].push(g.cardById('heart_5_0'));
  assert.ok(!hasKong());
  assert.ok(
    g.fourClearCombos(0).every((group) => group.length === 4 && group.some((c) => c.rank === '5')),
  );
});

test('最后四张 A 含贡牌可垫真杠，不算压杠，不阻塞收墩', () => {
  const g = new Game6(names, () => 0.1);
  g.startRound();
  const suits = ['spade', 'heart', 'club', 'diamond'];
  const group = (rank) => suits.map((s) => g.cardById(s + '_' + rank + '_0'));
  g.hands = [
    group('8'),
    ...suits.map((s) => ['3', '6', '7', '9'].map((r) => g.cardById(s + '_' + r + '_0'))),
    group('A'),
  ];
  g.scores = [120, 80];
  g.tributed.add('spade_A_0');
  assert.equal(g.comboDimension(g.hands[5]), null);
  g.startTrick(0);
  for (const i of [0, 5, 4, 3, 2, 1]) {
    assert.equal(g.currentSeat, i);
    if (i === 5)
      assert.deepEqual(
        g.legalPlays().map((p) => p.cardIds),
        [g.handIds(5)],
      );
    g.play(g.handIds(i));
  }
  assert.equal(g.lastTrick.winnerSeat, 0);
  assert.equal(g.phase, 'round_end');
});

function nextDeal(x, dealer = 0) {
  const g = new Game6(names, () => 0.1);
  g.startRound();
  g.dealerIndex = dealer;
  g.scores = dealer % 2 ? [x, 200 - x] : [200 - x, x];
  g.finishRound();
  g.nextRound();
  return g;
}

// 调换牌的位置，不制造重复牌或临时牌。
function moveIntoHand(g, seat, ids) {
  const hand = g.hands[seat];
  const keep = new Set(ids);
  for (const id of ids) {
    const from = [...g.hands, g.bottom].find((h) => h.includes(g.cardById(id)));
    if (from === hand) continue;
    const i = from.indexOf(g.cardById(id));
    const j = hand.findIndex((c) => !keep.has(c.id));
    [hand[j], from[i]] = [from[i], hand[j]];
  }
}
function scoringOnly(g, seat) {
  const ids = [...g.cardMap.values()]
    .filter((c) => c.rank === '10' || c.rank === 'K' || c.id === 'diamond_5_0')
    .map((c) => c.id);
  moveIntoHand(g, seat, ids);
  assert.equal(g.handScoring(seat).length, 17);
}
function skipSix(g) {
  for (let i = 0; i < 6; i++) g.reveal(null);
}

test('六个原庄位置，单贡或三贡每一组全分牌均须在首组交牌前重发，保留原配对', () => {
  for (let d = 0; d < 6; d++)
    for (const x of [120, 160]) {
      const expected = (x === 120 ? [0] : [0, 2, 4]).map((offset) => ({
        giver: (d + offset) % 6,
        taker: (d + offset + 1) % 6,
      }));
      for (const { giver } of expected) {
        const g = nextDeal(x, d);
        scoringOnly(g, giver);
        skipSix(g);
        assert.equal(g.phase, 'reveal');
        assert.equal(g.roundNo, 2);
        assert.equal(g.previousDealerIndex, d);
        assert.equal(g.dealerIndex, (d + 5) % 6);
        assert.equal(g.currentSeat, g.dealerIndex);
        assert.equal(g.redealCount, 1);
        assert.equal(g.tributePlan, x === 120 ? 'single' : 'triple');
        assert.deepEqual(g.scores, [0, 0]);
        assert.equal(g.tributeState, null);
        assert.equal(g.lastGive, null);
        assert.equal(g.tributed.size, 0);
        assert.equal(g.bottom.length, 6);
        assert.ok(g.hands.every((h) => h.length === 17));
        assert.equal(new Set([...g.hands.flat(), ...g.bottom].map((c) => c.id)).size, 108);
        skipSix(g);
        assert.equal(g.phase, 'tribute');
        assert.deepEqual(g.tributeState.pairs, expected);
        assert.equal(g.currentSeat, d);
      }
    }
});

test('免贡先判定，单贡一人亮、三贡两人亮均不因给牌人全分牌而重发', () => {
  for (const x of [120, 160]) {
    const g = nextDeal(x);
    scoringOnly(g, 0);
    const first = ['heart_3_0', 'diamond_3_0', 'club_3_0'];
    const second = ['heart_3_1', 'diamond_3_1', 'club_3_1'];
    moveIntoHand(g, 2, first);
    if (x === 160) moveIntoHand(g, 4, second);
    g.reveal(2,first);
    for (let i = 0; g.phase === 'reveal' && i < 8; i++) {
      g.reveal(x === 160 && g.currentSeat === 4 && g.revealCount() === 1 ? second : null);
    }
    assert.equal(g.revealCount(), x === 120 ? 1 : 2);
    assert.equal(g.phase, 'bury');
    assert.equal(g.tributePlan, 'none');
    assert.equal(g.redealCount, 0);
    assert.equal(g.handScoring(0).length, 17);
  }
});
test('三贡仅一人亮不免贡，连续两次重发仍为同副，清除旧亮牌', () => {
  const g = nextDeal(160);
  const first = ['heart_3_0', 'diamond_3_0', 'club_3_0'];
  for (const count of [1, 2]) {
    scoringOnly(g, 4);
    moveIntoHand(g, 2, first);
    g.reveal(2,first);
    for (let i = 0; g.phase === 'reveal' && g.redealCount < count && i < 8; i++) g.reveal(null);
    assert.deepEqual(
      [g.phase, g.roundNo, g.dealerIndex, g.previousDealerIndex, g.streak, g.tributePlan, g.redealCount],
      ['reveal', 2, 5, 0, 0, 'triple', count],
    );
    assert.deepEqual(g.reveals, []);
    assert.equal(g.revealed.size, 0);
    assert.equal(g.effectiveReveal, null);
    assert.equal(g.revealIdx, 0);
  }
});
test('收贡者全分牌不触发重发，给牌方两张并列最高无分牌仍可选', () => {
  const g = nextDeal(160);
  scoringOnly(g, 1);
  const jokers = ['joker_big_0', 'joker_big_1'];
  moveIntoHand(g, 0, jokers);
  skipSix(g);
  assert.equal(g.phase, 'tribute');
  assert.equal(g.redealCount, 0);
  assert.deepEqual(
    g
      .legalTributeGives(0)
      .map((c) => c.id)
      .sort(),
    jokers,
  );
  assert.throws(() => g.tributeGive(), /TRIBUTE_GIVE_NEED_CHOICE/);
  g.tributeGive(jokers[1]);
  assert.equal(g.lastGive.cardId, jokers[1]);
  assert.equal(g.currentSeat, 1);
  assert.deepEqual(
    g.legalTributeTakes(1).map((c) => c.id),
    [jokers[1]],
  );
});
