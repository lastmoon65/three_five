// test/reveal-sim.test.mjs — 亮牌同时进行 + 庄家埋底补亮（产品逻辑 V10）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../game/game.mjs';
import { Game6 } from '../game/game6.mjs';

test('同时亮牌：任意顺序提交、重复提交被拒、全部提交后才推进', () => {
  const g = new Game(['a', 'b', 'c', 'd']);
  g.startRound();
  g.reveal(3, null); // 座位 3 先提交（跳过）
  assert.equal(g.state().phase, 'reveal', '未全部提交前停留在亮牌阶段');
  assert.throws(() => g.reveal(3, null), /REVEAL_ALREADY_DONE/);
  g.reveal(0, null);
  g.reveal(1, null);
  g.reveal(2, null);
  assert.equal(g.state().phase, 'bury', '全部提交后等待庄家手动埋底');
});

test('庄家埋底补亮：无人亮牌时可用，基于 18 张手牌（含底牌），庄家方不造反', () => {
  const g = new Game(['a', 'b', 'c', 'd']);
  g.startRound();
  const deck = [...g.cardMap.values()];
  const threes = deck.filter((c) => c.rank === '3');
  const others = deck.filter((c) => c.rank !== '3' && c.points === 0); // 无分替补，确保可以手动埋底
  // 庄家手牌 2 张 3 + 底牌 1 张 3 → 补亮可凑三反
  g.hands[g.dealerIndex] = [threes[0], threes[1], ...others.slice(0, 10)];
  g.bottom = [threes[2], ...others.slice(10, 15)];
  for (let i = 0; i < 4; i++) g.reveal(i, null); // 全部不亮 → 扣底
  assert.equal(g.state().phase, 'bury');
  assert.equal(g.hands[g.dealerIndex].length, 18, '庄家已拿底牌（12+6）');
  const opts = g.legalReveals(g.dealerIndex);
  assert.ok(opts.some((o) => o.level === 'san'), '埋底阶段可选三反（含底牌 3）');
  const san = opts.find((o) => o.level === 'san');
  g.buryReveal(san.cardIds);
  assert.equal(g.state().effectiveReveal.level, 'san');
  assert.equal(g.state().rebellion, false, '庄家方亮番不造反');
  assert.equal(g.state().phase, 'bury', '补亮后仍停留在埋底，继续选牌扣底');
  assert.equal(g.powerOf(g.cardById(threes[0].id)), 996);
});

test('闲家先亮五番，庄家拿底后可补三番一次，不影响造反',()=>{
 const g=new Game([...'甲乙丙丁'],()=>0.1);
 g.startRound();
 g.tributePlan='single';
 const wu=['heart_5','club_5','diamond_5'];
 const san=['heart_3','club_3','diamond_3'];
 const rest=[...g.cardMap.values()].filter(c=>![...wu,...san].includes(c.id));
 g.bottom=[g.cardById(san[2]),...rest.filter(c=>!c.points).slice(0,5)];
 const pool=rest.filter(c=>!g.bottom.includes(c));
 g.hands=[san.slice(0,2),[],[],wu].map(ids=>[
   ...ids.map(id=>g.cardById(id)), ...pool.splice(0,12-ids.length),
 ]);
 g.reveal(3,wu);
 for(const seat of [2,0,1])g.reveal(seat,null);
 assert.equal(g.phase,'bury');
 g.buryReveal(san);
 assert.equal(g.reveals.length,2);
 assert.equal(g.rebellion,true);
 assert.equal(g.tributePlan,'none');
 assert.throws(()=>g.buryReveal(san),/REVEAL_AFTER_OTHERS/);
});

test('6 人版：庄家埋底补亮可用，造反等级不变', () => {
  const g = new Game6(['a', 'b', 'c', 'd', 'e', 'f']);
  g.startRound();
  const deck = [...g.cardMap.values()];
  const threes = deck.filter((c) => c.rank === '3');
  const others = deck.filter((c) => c.rank !== '3' && c.points === 0); // 无分替补，确保可以手动埋底
  g.hands[g.dealerIndex] = [threes[0], threes[1], ...others.slice(0, 15)];
  g.bottom = [threes[2], ...others.slice(15, 20)];
  for (let i = 0; i < 6; i++) g.reveal(i, null);
  assert.equal(g.state().phase, 'bury');
  const opts = g.legalReveals(g.dealerIndex);
  assert.ok(opts.some((o) => o.level === 'san'));
  g.buryReveal(opts.find((o) => o.level === 'san').cardIds);
  assert.equal(g.state().effectiveReveal.level, 'san');
  assert.equal(g.state().rebellionLevel, 0, '庄家方亮番不造反');
  assert.equal(g.state().phase, 'bury');
});
