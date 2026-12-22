import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../game/game.mjs';
import { Game6 } from '../game/game6.mjs';

for (const size of [4, 6]) {
  const id = (key) => (size === 6 ? key + '_0' : key);
  const san = ['diamond_3', 'club_3', 'spade_3'].map(id);
  const wu = ['heart_5', 'club_5', 'spade_5'].map(id);
  function setup() {
    const g = new (size === 4 ? Game : Game6)([...'甲乙丙丁戊己'], () => 0.01);
    g.startRound();
    const deck = [...g.cardMap.values()];
    const take = (ids) =>
      ids.map((k) => {
        const i = deck.findIndex((c) => c.id === k);
        assert.ok(i >= 0, k);
        return deck.splice(i, 1)[0];
      });
    g.bottom = take(['diamond_4', 'club_4', 'heart_4', 'spade_4', 'heart_8', 'heart_9'].map(id));
    g.hands = Array.from({ length: size }, () => []);
    g.hands[0] = take(wu);
    g.hands[1] = take(san);
    const length = size === 6 ? 17 : 12;
    for (const h of g.hands) h.push(...deck.splice(0, length - h.length));
    return g;
  }
  function done(g) {
    for (let i = 0; i < size; i++) if (!g.revealDone[i]) g.reveal(i, null);
  }
  test(size + '人 红桃、常主、亮番同门，主牌甩必须比较全桌，非法出牌原子拒绝', () => {
    const g = setup();
    const cards = (...keys) => keys.map((k) => g.cardById(id(k)));
    g.hands = Array.from({ length: size }, () => cards('diamond_9'));
    g.hands[0] = cards('heart_A', 'heart_K', 'spade_A', 'spade_9');
    g.hands[1] = cards('joker_big', 'spade_K');
    g.startTrick(0);
    for (const keys of [
      ['heart_A', 'heart_K'],
      ['spade_A', 'spade_9'],
    ]) {
      const ids = keys.map(id);
      const before = g.state();
      assert.throws(() => g.play(ids), /THROW_NOT_BIGGEST/);
      assert.deepEqual(g.state(), before);
      assert.ok(
        !g.legalPlays().some((p) => p.cardIds.length === 2 && ids.every((k) => p.cardIds.includes(k))),
      );
    }
    g.hands[1] = cards('heart_7', 'club_K');
    g.hands[size - 1] = cards('heart_Q', 'club_J', 'spade_3', 'club_A');
    g.revealed.set(id('spade_3'), 996);
    assert.equal(g.leadLegal(['heart_A', 'heart_K'].map(id)).ok, false);
    g.hands[0] = cards('diamond_5', 'joker_big', 'heart_A');
    g.revealed.clear();
    g.play(['diamond_5', 'joker_big'].map(id));
    assert.ok(g.responseLegal(['heart_Q', 'club_J'].map(id)));
    const before = g.state();
    assert.throws(() => g.play(['heart_Q', 'club_A'].map(id)), /ILLEGAL_RESPONSE/);
    assert.deepEqual(g.state(), before);
  });
  test(size + '人 庄五先亮，闲三仍能亮，全部提交后才免单贡', () => {
    const g = setup();
    g.tributePlan = 'single';
    g.reveal(0, wu);
    assert.ok(g.legalReveals(1).some((r) => r.level === 'san'));
    g.reveal(1, san);
    assert.equal(g.phase, 'reveal');
    assert.throws(() => g.reveal(1, null), /REVEAL_ALREADY_DONE/);
    done(g);
    assert.equal(g.rebellionLevel, 1);
    assert.equal(g.tributePlan, 'none');
    assert.equal(g.revealed.get(wu[0]), 998);
    assert.equal(g.revealed.get(san[0]), 996);
    assert.equal(g.reveals.length, 2);
    assert.equal(g.lastGive, null);
  });
  test(size + '人 庄家一方亮番不免贡，贡牌不得用于补亮', () => {
    const g = setup();
    g.tributePlan = 'single';
    g.reveal(0, wu);
    done(g);
    assert.equal(g.rebellionLevel, 0);
    assert.equal(g.phase, 'tribute');
    const h = setup();
    h.hands[0] = wu.map((i) => h.cardById(i));
    h.tributed.add(wu[0]);
    h.phase = 'bury';
    assert.equal(h.legalReveals(0).length, 0);
    assert.throws(() => h.buryReveal(wu), /REVEAL_TRIBUTED/);
    assert.equal(h.revealed.size, 0);
  });
}
test('两副牌的并列边界任选实体，别家的同力牌不压', () => {
  const g = new Game6([...'甲乙丙丁戊己'], () => 0.01);
  g.startRound();
  g.hands = g.hands.map(() => []);
  g.hands[0] = ['club_A_0', 'club_K_0', 'club_K_1'].map((id) => g.cardById(id));
  g.hands[1] = [g.cardById('club_Q_0')];
  g.startTrick(0);
  assert.equal(g.legalPlays().filter((p) => p.cardIds.length === 2).length, 2);
  g.hands[1].push(g.hands[0].pop());
  assert.equal(g.leadLegal(['club_A_0', 'club_K_0']).ok, true);
});

test('六人双副牌跨队同番，两名同番均获加成，庄家方不计免贡人数', () => {
  const g = new Game6([...'甲乙丙丁戊己'], () => 0.01);
  g.startRound();
  g.tributePlan = 'triple';
  for (const i of [0, 1]) {
    const ids = ['heart', 'club', 'spade'].map((s) => s + '_3_' + i);
    g.hands[i] = ids.map((id) => g.cardById(id));
    g.reveal(i, ids);
  }
  for (const i of [5, 4, 3, 2]) g.reveal(i, null);
  assert.equal(g.revealed.size, 6);
  assert.equal(g.rebellionLevel, 1);
  assert.equal(g.tributePlan, 'triple');
  assert.equal(g.phase, 'tribute');
});
test('闲家先亮三番，庄家后亮五番，不覆盖免贡资格和牌力', () => {
  const g = new Game([...'甲乙丙丁'], () => 0.01);
  g.startRound();
  g.tributePlan = 'double';
  for (const i of [1, 0]) {
    const ids = ['spade', 'club', 'heart'].map((s) => s + '_' + (i ? '3' : '5'));
    g.hands[i] = ids.map((id) => g.cardById(id));
    g.reveal(i, ids);
  }
  g.reveal(2, null);
  g.reveal(3, null);
  assert.equal(g.rebellionLevel, 1);
  assert.equal(g.tributePlan, 'none');
  assert.equal(g.revealed.get('spade_3'), 996);
  assert.equal(g.revealed.get('spade_5'), 998);
});
