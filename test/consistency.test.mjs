import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../game/game.mjs';

function table(...hands) {
  const g = new Game(['甲', '乙', '丙', '丁'], () => 0.12);
  g.startRound();
  hands.forEach((cards, seat) => {
    g.hands[seat] = cards.split(' ').map((id) => g.cardById(id));
  });
  return g;
}
function rejectWithoutChange(g, action) {
  const before = g.state();
  assert.throws(action);
  assert.deepEqual(g.state(), before);
}
test('亮牌必须是三张不同的实体牌', () => {
  const g = table('heart_5 club_6');
  rejectWithoutChange(g, () => g.reveal(Array(3).fill('heart_5')));
});
test('埋底六张必须都在本人手里', () => {
  const g = table('spade_3 spade_4 spade_6 spade_7 spade_8 spade_9', 'club_A');
  g.phase = 'bury';
  rejectWithoutChange(g, () => g.bury([...g.handIds(0).slice(0, 5), 'club_A']));
});
test('领牌不能把单张重复计分', () => {
  const g = table('heart_K club_8');
  g.startTrick(0);
  rejectWithoutChange(g, () => g.play(Array(4).fill('heart_K')));
});
test('服务端给出的四张甩牌提示可实际打出', () => {
  const g = table('spade_A spade_K spade_10 spade_9','spade_7','heart_A','club_A');
  g.startTrick(0);
  const pick = g.legalPlays().find((p) => p.dimension === 'throw' && p.cardIds.length === 4);
  assert.ok(pick);
  g.play(pick.cardIds);
  assert.equal(g.trick.dimension, 'throw');
});
test('假杠响应不能只出一张牌', () => {
  const g = table(
    'spade_Q spade_A club_A diamond_A',
    'heart_9',
    'club_9',
    'heart_3 heart_4 heart_5 heart_6',
  );
  g.startTrick(0);
  g.play(g.handIds(0));
  rejectWithoutChange(g, () => g.play(['heart_3']));
});
test('新墩非法操作不能清掉已经结算的一墩', () => {
  const g = table('heart_A heart_K', 'heart_3 club_3', 'heart_6 club_6', 'heart_7 club_7');
  g.startTrick(0);
  for (const seat of [0, 3, 2, 1]) g.play([g.handIds(seat)[0]]);
  rejectWithoutChange(g, () => g.play(['club_7']));
});
test('已亮出的副花色三反领出，须优先跟主牌', () => {
  const g = table('spade_3 club_3 heart_3', 'heart_K', 'club_K', 'spade_A heart_A');
  g.reveal(g.handIds(0));
  g.startTrick(0);
  g.play(['spade_3']);
  assert.deepEqual(
    g.legalPlays().map((p) => p.cardIds),
    [['heart_A']],
  );
});

test('先判门槛，再由上副输家进贡给赢家；埋底属于新庄', () => {
  for (let d = 0; d < 4; d++)
    for (const x of [39, 40, 59, 60, 79, 80, 100]) {
      const g = table();
      g.dealerIndex = d;
      g.scores = d % 2 ? [x, 100 - x] : [100 - x, x];
      g.finishRound();
      g.nextRound();
      for (let i = 0; i < 4; i++) g.reveal(null);
      const pairs = [
        { giver: d, taker: (d + 3) % 4 },
        { giver: (d + 2) % 4, taker: (d + 1) % 4 },
      ];
      assert.deepEqual(g.tributeState?.pairs || [], pairs.slice(0, x >= 80 ? 2 : x >= 60 ? 1 : 0));
      while (g.phase === 'tribute') {
        g.tributeGive();
        g.tributeTake((g.handMain(g.currentSeat)[0] || g.hands[g.currentSeat][0]).id);
      }
      assert.equal(g.currentSeat, x >= 40 ? (d + 3) % 4 : d);
      assert.equal(new Set([...g.hands.flat(), ...g.bottom].map((c) => c.id)).size, 54);
    }
});

test('四清超过四张分牌时，10 和 K 先于 5；一张分牌搭三主，不能用整杠替代', () => {
  const g = table(
    'spade_4 heart_4 diamond_4 club_4',
    'club_6',
    'heart_5 club_8 diamond_8 spade_8 heart_8 heart_6 heart_7',
    'heart_10 club_10 spade_K diamond_K club_5',
  );
  g.startTrick(0);
  g.play(g.handIds(0));
  assert.deepEqual(
    g.legalPlays().map((p) => p.cardIds),
    [g.handIds(3).slice(0, 4)],
  );
  g.play(g.legalPlays()[0].cardIds);
  assert.deepEqual(
    g.legalPlays().map((p) => p.cardIds),
    [['heart_5', 'heart_8', 'heart_6', 'heart_7']],
  );
});
