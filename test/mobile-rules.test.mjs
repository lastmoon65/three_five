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
      assert.equal(g.leadLegal(ids).reason, 'THROW_NOT_BIGGEST');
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
  const ids = (i) => ['spade', 'club', 'heart'].map((s) => s + '_' + (i ? '3' : '5'));
  const rest = [...g.cardMap.values()].filter((c) => ![...ids(0), ...ids(1)].includes(c.id));
  for (let i = 0; i < 4; i++) {
    const triple = i < 2 ? ids(i).map((id) => g.cardById(id)) : [];
    g.hands[i] = triple.concat(rest.splice(0, 12 - triple.length));
  }
  g.bottom = rest;
  for (const i of [1, 0, 2, 3]) g.reveal(i, i < 2 ? ids(i) : null);
  assert.equal(g.rebellionLevel, 1);
  assert.equal(g.tributePlan, 'none');
  assert.equal(g.revealed.get('spade_3'), 996);
  assert.equal(g.revealed.get('spade_5'), 998);
});

for (const count of [4, 6]) {
  for (const fake of [false,true]) {
    test(count+' 人 · '+(fake?'真杠压假杠':'真杠对压')+'，A 最大，2 小于 3',()=>{
      const g=new (count===4?Game:Game6)([...'甲乙丙丁戊己'],()=>0.1);
      g.startRound();
      const card=(s,r)=>g.cardById(s+'_'+r+(count===6?'_0':''));
      const kong=r=>['spade','heart','club','diamond'].map(s=>card(s,r));
      const first=fake?[card('spade','Q'),...kong('8').slice(0,3)]:kong('2');
      const sets=[first,...(fake?[kong('2')]:[]),kong('3'),kong('A')];
      const plays=sets.map((cards,i)=>({seat:i,cardIds:cards.map(c=>c.id)}));
      assert.equal(g.resolveKong(plays.slice(0,fake?3:2)),fake?2:1);
      assert.equal(g.resolveKong(plays),fake?3:2);
      assert.ok(g.powerOf(card('heart','2'))>g.powerOf(card('heart','A')));
    });
  }
}
test('六人单贡被免后，拿底不足六张无分牌须恢复原进贡档与庄位',()=>{
 const g=new Game6([...'甲乙丙丁戊己'],()=>0.01);
 g.startRound();
 g.scores=[120,80];g.dealerIndex=1;g.finishRound();g.nextRound();
 const all=[...g.cardMap.values()];
 const points=all.filter(c=>c.points);
 const rest=all.filter(c=>!c.points);
 g.hands[0]=points.splice(0,17);
 g.bottom=[points.shift(),...rest.filter(c=>c.rank!=='3').slice(0,5)];
 const deck=[...rest,...points].filter(c=>!g.bottom.includes(c)).sort((a,b)=>Number(b.rank==='3')-Number(a.rank==='3'));
 for(let i=1;i<6;i++)g.hands[i]=deck.splice(0,17);
 const [offer]=g.legalReveals(1);
 assert.equal(offer.groups.filter(o=>o.level==='san').length,2);
 g.reveal(1,offer.cardIds);
 assert.equal(g.reveals.filter(r=>r.level==='san').length,2);
 for(const i of [0,2,3,4,5])g.reveal(i,null);
 assert.deepEqual([g.phase,g.roundNo,g.dealerIndex,g.previousDealerIndex,g.redealCount,g.tributePlan],['reveal',2,0,1,1,'single']);
 assert.equal(g.rebellionLevel,0);
 assert.ok(g.revealDone.every(b=>!b));
 for(let i=0;i<6;i++)g.reveal(i,null);
 assert.deepEqual(g.tributeState.pairs,[{giver:1,taker:2}]);
});
