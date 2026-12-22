import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../game/game.mjs';
import { Game6 } from '../game/game6.mjs';

for (const n of [4, 6]) {
  const id = (key) => n === 6 ? key + '_0' : key;
  function table() {
    const g = new (n === 6 ? Game6 : Game)([...'甲乙丙丁戊己'].slice(0, n), () => 0.01);
    g.startRound();
    g.hands = Array.from({ length: n }, () => []);
    g.startTrick(0);
    const set = (seat, ...keys) => {
      g.hands[seat] = keys.map((key) => g.cardById(id(key)));
    };
    ['A', '4', 'K', '6', '7', '8'].slice(0, n).forEach((r, i) => {
      set(i, 'spade_' + r, 'club_' + r, 'heart_' + r);
    });
    set(0, 'spade_A', 'spade_9', 'spade_3');
    return { g, set };
  }

  test(n + '人 不能预判暗牌，队友持 K 时只单出选中最小的 9，结墩等张', () => {
    const { g, set } = table();
    const hints = () => g.legalPlays({ includeThrows: false });
    const visible = hints();
    assert.ok(visible.every((p) => p.dimension === 'single'));
    set(2, 'spade_5', 'club_K', 'heart_K');
    const ids = ['spade_A', 'spade_9'].map(id);
    assert.equal(g.leadLegal(ids).ok, true);
    assert.deepEqual(hints(), visible);
    set(2, 'spade_K', 'club_K', 'heart_K');
    g.play(ids);
    assert.equal(g.state().trick.throwFailed, true);
    assert.deepEqual(g.trick.plays[0].cardIds, [id('spade_9')]);
    assert.equal(g.currentSeat, n - 1);
    for (let i = n - 1; i > 0; i--) {
      assert.equal(g.playHints().count, 1);
      g.play([g.hands[i][0].id]);
    }
    const completed = n === 6 ? g.lastTrick : g.trick;
    assert.equal(completed.throwFailed, true);
    assert.equal(completed.winnerSeat, 2);
    assert.equal(completed.pointsWon, 10);
    assert.ok(g.hands.every((h) => h.length === 2));
    assert.deepEqual(g.handIds(0), ['spade_A', 'spade_3'].map(id));
    const last = g.state();
    assert.throws(() => g.play(['club_K', 'heart_K'].map(id)), /BAD_LEAD/);
    assert.deepEqual(g.state(), last);
    g.play([id('heart_K')]);
    assert.equal(g.state().trick.throwFailed, false);
  });

  test(n + '人 主牌甩漏了大牌，按实际牌力与原始顺序裁决，不按点击顺序', () => {
    const { g, set } = table();
    set(0, 'club_J', 'diamond_J', 'spade_3', 'diamond_5', 'heart_8');
    g.revealed.set(id('spade_3'), 996);
    const ids = ['diamond_J', 'spade_3', 'club_J'].map(id);
    assert.equal(g.leadLegal(ids).reason, 'THROW_NOT_TOP');
    g.play(ids);
    assert.equal(g.trick.dimension, 'single');
    assert.deepEqual(g.trick.plays[0].cardIds, [id('club_J')]);
  });

  test(n + '人 混门、重复和他人牌被拒绝，合法杠优先于甩牌', () => {
    const { g, set } = table();
    set(0, 'club_2', 'diamond_2', 'heart_2', 'spade_2', 'spade_A');
    const before = g.state();
    for (const keys of [['club_2', 'spade_A'], ['club_2', 'club_2'], ['spade_A', 'spade_K']]) {
      assert.throws(() => g.play(keys.map(id)));
      assert.deepEqual(g.state(), before);
    }
    g.play(g.handIds(0).slice(0, 4));
    assert.equal(g.trick.dimension, 'true_kong');
    assert.equal(g.state().trick.throwFailed, false);
  });
}
