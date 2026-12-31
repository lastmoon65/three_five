import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, describeKong, playCall, combosOf } from '../game/game.mjs';
import { Game6 } from '../game/game6.mjs';
import { voiceMap } from '../public-net/voice-map.js';

function table(n) {
  const g = new (n === 6 ? Game6 : Game)([...'甲乙丙丁戊己'].slice(0, n), () => 0.01);
  g.startRound();
  const card = (key, deck = 0) => g.cardById(n === 6 ? key + '_' + deck : key);
  const of = (...keys) => keys.map(k => card(k));
  const group = (rank, count = 4) => [...g.cardMap.values()].filter(c => c.rank === rank).slice(0, count);
  const fake = (rank, deck = 0) => [card('spade_Q', deck), ...group(rank, 3)];
  return { g, card, of, group, fake };
}

const ids = cards => cards.map(c => c.id);
const plays = (...sets) => sets.map((cards, seat) => ({ seat, cardIds: ids(cards) }));

for (const n of [4, 6]) {
  for (const rank of ['3', '5']) {
    test(n + '人 亮过的 ' + rank + ' 只当主牌，不能借出杠、垫牌或提示复用', () => {
      const { g, group, fake, card } = table(n);
      const four = group(rank);
      g.hands[0] = [...four, card('spade_Q')];
      g.reveal(0, ids(four.slice(0, 3)));
      assert.equal(g.handMain(0).length >= 4, true);
      g.startTrick(0);
      for (const cs of [four, fake(rank)]) {
        assert.equal(describeKong(g, cs), null);
        assert.ok(!['true_kong', 'fake_kong'].includes(g.leadLegal(ids(cs)).dimension));
        assert.equal(g.resolveKong(plays(group('2'), cs)), 0);
      }
      assert.ok(g.legalPlays({ includeThrows: false }).every(p => p.dimension === 'single'));
      assert.ok(g.leadLegal([four[0].id]).ok);
      g.hands[0] = four;
      g.trick.dimension = 'true_kong';
      g.trick.plays = [{ seat: 1, cardIds: ids(group('2')) }];
      assert.ok(g.responseLegal(ids(four)), '最后四张可以按普通优先级垫牌');
    });
  }

  for (const dim of ['true_kong', 'fake_kong']) {
    test(n + '人 ' + dim + ' 跟牌候选、按钮范围与实际拒绝一致', () => {
      const { g, group, fake, of } = table(n);
      g.hands[0] = dim === 'true_kong' ? group('7') : fake('7');
      const main = of('heart_6', 'club_J', 'heart_A', 'diamond_2', 'spade_J');
      const sub = of('club_9', 'club_6', 'club_8', 'spade_K', 'diamond_A');
      const [first, second] = dim === 'true_kong' ? [main, sub] : [sub, main];
      g.startTrick(0);
      g.play(g.handIds(0));
      for (const count of [0, 1, 2, 3, 4, 5]) {
        const hand = [...first.slice(0, count), ...second];
        g.hands[n - 1] = hand;
        const valid = combosOf(hand, 4).filter(cs =>
          cs.filter(c => first.includes(c)).length === Math.min(4, count));
        const options = g.legalPlays();
        assert.deepEqual(options.map(p => p.cardIds), valid.map(ids));
        assert.deepEqual(new Set(g.playHints().allowed), new Set(ids(valid.flat())));
        for (const cs of combosOf(hand, 4)) {
          assert.equal(g.responseLegal(ids(cs)), cs.filter(c => first.includes(c)).length === Math.min(count, 4));
        }
      }
      const before = g.state();
      assert.throws(() => g.play(ids(second.slice(0, 4))), /ILLEGAL_RESPONSE/);
      assert.deepEqual(g.state(), before);
      g.play(ids(first.slice(0, 4)));
      assert.equal(g.currentSeat, n - 2);
    });
  }

  test(n + '人 真杠胜假杠，四门 4 跟杠只算真杠，首家牌型决定后续优先级', () => {
    const { g, of, group, fake } = table(n);
    assert.equal(g.resolveKong(plays(fake('A'), group('2'))), 1);
    assert.equal(describeKong(g, group('4'), true).dimension, 'four_clear');
    assert.equal(describeKong(g, group('4')).dimension, 'true_kong');
    g.hands[0] = group('2');
    g.hands[n-1] = [...fake('A'), ...of('heart_6','club_J','heart_K','heart_Q')];
    g.hands[n-2] = [...group('4'), ...of('heart_7','spade_J','heart_8','heart_9')];
    g.startTrick(0);
    g.play(ids(group('2')));
    g.play(ids(fake('A')));
    assert.equal(g.trick.dimension, 'true_kong');
    assert.equal(g.responseLegal(ids(of('club_4','diamond_4','spade_4','heart_7'))), false);
    g.play(ids(group('4')));
    assert.equal(g.trick.dimension, 'true_kong');
    assert.equal(g.resolveKong(g.trick.plays), n-2);
  });
}

test('六人 假杠比三张牌点数，同点先出大，交换或亮番不能压杠', () => {
  const { g, fake, card } = table(6);
  assert.equal(g.resolveKong(plays(fake('2'), fake('A', 1))), 1);
  assert.equal(g.resolveKong(plays(fake('K'), fake('7', 1))), 0);
  const other = [card('spade_Q', 1), ...['heart_7','diamond_7','club_7'].map(k => card(k, 1))];
  assert.equal(g.resolveKong(plays(fake('7'), other)), 0);
  g.tributed.add(card('spade_Q',1).id);
  assert.equal(g.resolveKong(plays(fake('2'), fake('A', 1))), 0);
});

test('六人 7 张 3 和 6 张 5 自动全亮，全桌只计一名闲家，不能拆组或部分生效', () => {
  const { g, group, card } = table(6);
  const threes = group('3', 7), fives = group('5', 6);
  g.hands[1] = [...threes, ...fives, card('spade_J'), card('spade_7'), card('club_9'), card('club_2')];
  const [option] = g.legalReveals(1);
  assert.deepEqual(option.groups.map(group => group.level), ['wu','wu','san','san']);
  const before = g.state();
  assert.throws(() => g.reveal(1, ids(threes.slice(0, 3))), /REVEAL_ALL_GROUPS/);
  assert.throws(() => g.reveal(1, ids([...threes.slice(0, 5), fives[0]])), /REVEAL_SAME_RANK/);
  assert.throws(() => g.reveal(1, [...option.cardIds.slice(0,-1), option.cardIds[0]]), /REVEAL_NEED_3/);
  assert.deepEqual(g.state(), before);
  g.tributePlan = 'triple';
  g.previousDealerIndex = 1;
  g.reveal(1, option.cardIds);
  for (const i of [2,3,4,5,0]) g.reveal(i, null);
  assert.equal(g.revealed.size, 12);
  assert.equal(g.rebellionLevel, 1);
  assert.equal(g.tributePlan, 'triple');
  assert.equal(g.phase, 'tribute');
  assert.equal(g.powerOf(card('diamond_5')), 1000);
  assert.equal(g.isRevealed(threes[6]), false);
});

test('六人 补亮同样取满，不包含已交换或初亮过的实体牌，不修改造反人数', () => {
  const {g,group} = table(6);
  g.hands[0] = group('3',3);
  g.reveal(0, g.handIds(0));
  g.hands[0] = [...group('3', 7), ...group('5', 7)];
  g.tributed.add(g.hands[0][3].id);
  g.tributed.add(g.hands[0][7].id);
  g.phase = 'bury';
  const [option] = g.legalReveals(0);
  assert.equal(option.cardIds.length,9);
  assert.throws(() => g.buryReveal(option.cardIds.slice(0,3)), /REVEAL_ALL_GROUPS/);
  assert.equal(g.extraDone, false);
  g.buryReveal(option.cardIds);
  assert.equal(g.revealed.size,12);
  assert.equal(g.rebellionLevel,0);
  assert.equal(g.extraDone,true);
  assert.equal(g.legalReveals(0).length, 0);
});

test('报牌用实际牌而非尝试甩出的牌，平手跟牌，首次主压副毙牌，再压大你', () => {
  const {g,card,of} = table(6);
  const list = [card('spade_9'),card('spade_9',1),card('diamond_A'),card('heart_7'),card('heart_K')];
  const cards = plays(...list.map(c => [c]));
  const calls = cards.map((p,i) => playCall(g,{dimension:'single',plays:cards.slice(0,i+1)}));
  assert.deepEqual(calls.map(c=>c.key),['spade_9','follow','follow','trump','beat']);
  g.hands[0] = of('spade_A','spade_9');
  g.hands[1] = of('spade_K');
  g.startTrick(0);
  g.play(g.handIds(0));
  assert.equal(g.trick.throwFailed,true);
  assert.deepEqual(playCall(g,g.trick),{seat:0,key:'spade_9'});
});

test('六个座位都能播报 54 种牌面、4 种牌型和 3 种跟牌动作', () => {
  assert.equal(voiceMap.length,6);
  const {g}=table(4);
  let end=0;
  for(const voice of voiceMap) {
    for(const c of g.cardMap.values()) assert.ok(voice[c.id]);
    for(const cue of ['true_kong','fake_kong','four_clear','throw','trump','beat','follow']) assert.ok(voice[cue]);
    for(const [start,length] of Object.values(voice)){
      assert.ok(start>=end && length>0.15);
      end=start+length;
    }
  }
});
