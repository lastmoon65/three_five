// game/game.mjs — 《红心对决》四人规则引擎与 V10 共用判定
// 纯 ES Module，无 DOM、无 Node 内置模块依赖，浏览器与 Node 均可 import。

const RANKS = ['3','4','5','6','7','8','9','10','J','Q','K','A','2'];
const SUITS = ['spade','heart','club','diamond'];
const POINT_MAP = { '5':5, '10':10, 'K':10 };
// 真杠按点数比较。单牌的 2 和 J 仍按常主牌力比较。
export const TRUE_KONG_RANK_VALUE = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'10':10,J:11,Q:12,K:13,A:14 };
const HEART_MAIN_POWER = { A:214,K:213,Q:212,'10':210,'9':209,'8':208,'7':207,'6':206,'5':205,'4':204,'3':203 };
const SUB_POWER = { A:114,K:113,Q:112,'10':110,'9':109,'8':108,'7':107,'6':106,'5':105,'4':104,'3':103 };

export function basePower(suit, rank) {
  if (suit === 'joker') return rank === 'big' ? 799 : 798;
  if (suit === 'diamond' && rank === '5') return 1000;
  if (suit === 'spade' && rank === 'Q') return 699;
  if (rank === 'J') return suit === 'heart' ? 599 : 598;
  if (rank === '2') return suit === 'heart' ? 589 : 588;
  if (suit === 'heart') return HEART_MAIN_POWER[rank];
  return SUB_POWER[rank];
}

export function createDeck() {
  const deck = [];
  for (const suit of SUITS) for (const rank of RANKS) deck.push({ id:`${suit}_${rank}`, suit, rank, power:basePower(suit, rank), points:POINT_MAP[rank] || 0 });
  deck.push({ id:'joker_big', suit:'joker', rank:'big', power:799, points:0 });
  deck.push({ id:'joker_small', suit:'joker', rank:'small', power:798, points:0 });
  return deck;
}

export function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// 常主：方块5、大小王、黑桃Q、四个J、四个2
export function isChangZhu(c) {
  if (c.suit === 'joker') return true;
  if (c.suit === 'diamond' && c.rank === '5') return true;
  if (c.suit === 'spade' && c.rank === 'Q') return true;
  if (c.rank === 'J' || c.rank === '2') return true;
  return false;
}

// 主牌 = 常主 + 红桃（含亮出的三五反）
export function isMain(c) { return isChangZhu(c) || c.suit === 'heart'; }

// 牌面花色辅助函数。对局跟牌使用 follow / suitOf，所有主牌统一归类。
export function followSuit(c) {
  if (isChangZhu(c)) return null;
  if (c.suit === 'heart') return 'heart';
  return c.suit;
}

function isFakeKong(cards) {
  if (cards.length !== 4) return false;
  const rest = cards.filter(c => c.id !== 'spade_Q');
  return rest.length === 3 && sameRank(rest);
}

export function sameRank(cards) { return cards.length > 0 && cards.every(c => c.rank === cards[0].rank); }

export function newGame(names, rng) { return new Game(names, rng); }

// V10 §9. 红桃与常主、亮番同为一门。副牌只比较对应花色。
const category=(g,c)=>isMain(c)||g.isRevealed(c)?'main':c.suit;
export function checkThrow(g,cards){
 const suit=category(g,cards[0]);
 if(cards.some(c=>category(g,c)!==suit))return {ok:false,reason:'BAD_LEAD'};
 const floor=Math.min(...cards.map(c=>g.powerOf(c)));
 const higher=c=>category(g,c)===suit && g.powerOf(c)>floor;
 if(g.hands[g.currentSeat].some(c=>!cards.includes(c)&&higher(c)))return {ok:false,reason:'THROW_NOT_TOP'};
 if(g.hands.some((hand,seat)=>seat!==g.currentSeat && hand.some(higher)))return {ok:false,reason:'THROW_NOT_BIGGEST'};
 return {ok:true,dimension:'throw'};
}

// 仅在确认领出时裁决。校验失败前不清空上一墩，也不公开未打出的牌。
export function commitLead(g, ids, newTrick) {
  const result = g.leadLegal(ids);
  const failed = result.reason === 'THROW_NOT_TOP' || result.reason === 'THROW_NOT_BIGGEST';
  if (!result.ok && !failed) throw new Error(result.reason || 'BAD_LEAD');
  if (newTrick) g.startTrick(g.currentSeat);
  if (!failed) {
    g.trick.dimension = result.dimension;
    return ids;
  }
  const selected = new Set(ids);
  let lowest;
  for (const card of g.hands[g.currentSeat]) {
    if (selected.has(card.id) && (!lowest || g.powerOf(card) < g.powerOf(lowest))) lowest = card;
  }
  g.trick.dimension = 'single';
  g.trick.throwFailed = true;
  return [lowest.id];
}

// 联网领出提示只列本人的单牌和完整牌型，不能用其他人的手牌筛选提示。
export function leadChoices(g,out,includeThrows){
 if (!includeThrows) return dedupe(out).filter(({cardIds}) =>
   cardIds.length === 1 || !g.hasTributed(cardIds.map(id => g.cardById(id)))
 );
 const groups=new Map();
 for(const c of g.hands[g.currentSeat]){
   const key=category(g,c);
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(c);
 }
 for(const group of groups.values()){
   group.sort((a,b)=>g.powerOf(b)-g.powerOf(a));
   for(let size=2;size<=group.length;size++){
     const floor=g.powerOf(group[size-1]);
     const must=group.filter(c=>g.powerOf(c)>floor);
     const tied=group.filter(c=>g.powerOf(c)===floor);
     for(const tail of combosOf(tied,size-must.length)){
       out.push({cardIds:must.concat(tail).map(c=>c.id)});
     }
   }
 }
 const choices=[];
 for(const {cardIds} of dedupe(out)){
   const r=g.leadLegal(cardIds);
   if(r.ok)choices.push({cardIds,dimension:r.dimension});
 }
 return choices;
}

export function highestTribute(game, seat, nonScoringOnly) {
  // 服务端手牌保持发牌顺序。并列时保留在前的那张，客户端理牌不影响选择。
  let best = null;
  for (const card of game.hands[seat]) {
    if (nonScoringOnly && card.points) continue;
    if (!best || game.powerOf(card) > game.powerOf(best)) best = card;
  }
  return best;
}

// 四人和六人共用亮牌时序。currentSeat 仅为旧客户端提供未提交席位的提示。
export function resetReveals(g) {
  g.reveals=[];
  g.revealDone=g.players.map(()=>false);
  g.rebellion=false;
  g.rebellionLevel=0;
  g.tributeOutcome='';
  g.extraDone=false;
}
export function revealChoices(g,seat){
  if(g.phase==='reveal'){
    if(g.revealDone[seat])return [];
  }else if(g.phase!=='bury'||seat!==g.dealerIndex||g.extraDone)return [];
  const out=[];
  for(const [rank,level] of [['5','wu'],['3','san']]){
    const cards=g.hands[seat].filter(c=>c.rank===rank && !g.tributed.has(c.id) && !g.reveals.some(r=>r.cardIds.includes(c.id)));
    if(cards.length>=3)out.push({level,cardIds:cards.slice(0,3).map(c=>c.id)});
  }
  return out;
}
function recordReveal(g,seat,ids,extra){
 if(!Array.isArray(ids)||ids.length!==3||new Set(ids).size!==3)throw new Error('REVEAL_NEED_3');
 if(ids.some(id=>!g.handIds(seat).includes(id)))throw new Error('CARD_NOT_IN_HAND');
 const cards=ids.map(id=>g.cardById(id));
 if(!sameRank(cards))throw new Error('REVEAL_SAME_RANK');
 const level=cards[0].rank==='5'?'wu':cards[0].rank==='3'?'san':null;
 if(!level)throw new Error('REVEAL_RANK_35');
 if(g.hasTributed(cards))throw new Error('REVEAL_TRIBUTED');
 if(ids.some(id=>g.reveals.some(r=>r.cardIds.includes(id))))throw new Error('REVEAL_ALREADY_USED');
 const record={seat,level,cardIds:ids.slice(),extra};
 for(const c of cards)g.revealed.set(c.id,level==='san'?996:c.suit==='diamond'?1000:998);
 g.reveals.push(record);
 g.effectiveReveal=record;
}
export function submitReveal(g,seat,ids){
 if(g.phase!=='reveal')throw new Error('BAD_PHASE');
 if(!Number.isInteger(seat)||!g.players[seat])throw new Error('BAD_SEAT');
 if(g.revealDone[seat])throw new Error('REVEAL_ALREADY_DONE');
 if(ids!=null)recordReveal(g,seat,ids,false);
 g.revealDone[seat]=true;
 g.revealIdx++;
 const next=g.revealOrder.find(s=>!g.revealDone[s]);
 if(next!=null){g.currentSeat=next;return;}
 g.rebellionLevel=g.reveals.filter(r=>r.seat%2!==g.dealerIndex%2).length;
 g.rebellion=g.rebellionLevel>0;
 const plan=g.tributePlan;
 // 重发后必须重新裁定免贡，不能沿用本次已减免的进贡档。
 g.originalTributePlan=plan;
 const exempt=g.rebellionLevel>=(plan==='triple'?2:1);
 if(exempt)g.tributePlan='none';
 const text={single:'单贡',double:'双贡',triple:'三贡',none:'无贡'};
 g.tributeOutcome=plan==='none'?(g.rebellion?'造反成功 · 本副无贡':'本副无贡'):exempt?'造反成功 · 免'+text[plan]:g.rebellion?'一人造反 · 仍需三贡':'未造反 · '+text[plan];
 if(g.tributePlan==='none')g.enterBury();else g.enterTribute();
}
export function supplement(g,ids){
 if(g.phase!=='bury')throw new Error('BAD_PHASE');
 if(g.extraDone)throw new Error('REVEAL_AFTER_OTHERS');
 recordReveal(g,g.dealerIndex,ids,true);
 g.extraDone=true;
}

export class Game {
  constructor(names, rng) {
    this.names = names.slice(0, 4);
    this.rng = rng || Math.random;
    this.players = this.names.map((name, i) => ({ index:i, name, team:i % 2 }));
    this.cardMap = new Map(createDeck().map(c => [c.id, c]));
    this.roundNo = 0;
    this.dealerIndex = null;
    this.streak = 0;
    this.phase = 'idle';
    this.hands = null;
    this.bottom = null;
    this.buriedBy = null;
    this.revealed = new Map();
    this.tributed = new Set();
    this.effectiveReveal = null;
    this.tributePlan = 'none';
    this.redealCount = 0;
    this.tributeState = null;
    this.scores = [0, 0];
    this.trick = null;
    this.currentSeat = null;
    this.revealOrder = null;
    this.revealIdx = 0;
    resetReveals(this);
    this.result = null;
    this.rebellion = false;
    this.lastGive = null;
  }

  startRound({ redeal = false } = {}) {
    if (redeal) {
      this.redealCount++;
      this.tributePlan = this.originalTributePlan;
    } else {
      if (this.roundNo === 0) {
        this.dealerIndex = Math.floor(this.rng() * 4);
        this.streak = 0;
      } else if (this.result) {
        this.dealerIndex = this.result.newDealerIndex;
        this.streak = this.result.streak;
      }
      this.previousDealerIndex = this.result?.previousDealerIndex ?? this.dealerIndex;
      this.roundNo++;
      this.tributePlan = this.result ? this.result.tribute : 'none';
      this.redealCount = 0;
      this.originalTributePlan = this.tributePlan;
    }
    const deck = shuffle([...this.cardMap.values()], this.rng);
    this.hands = [[], [], [], []];
    for (let i = 0; i < 4; i++) this.hands[i] = deck.slice(i * 12, i * 12 + 12);
    this.bottom = deck.slice(48, 54);
    this.revealed = new Map();
    this.tributed = new Set();
    this.effectiveReveal = null;
    this.tributeState = null;
    this.scores = [0, 0];
    this.trick = null;
    this.result = null;
    this.rebellion = false;
    this.lastGive = null;
    this.buriedBy = null;
    this.phase = 'reveal';
    this.revealOrder = [this.dealerIndex, (this.dealerIndex + 3) % 4, (this.dealerIndex + 2) % 4, (this.dealerIndex + 1) % 4];
    this.revealIdx = 0;
    resetReveals(this);
    this.currentSeat = this.revealOrder[0];
  }

  nextRound() {
    if (this.phase !== 'round_end') throw new Error('NOT_ROUND_END');
    this.startRound();
  }

  roundResult() { return this.result; }

  // ---------- 工具 ----------
  cardById(id) {
    const c = this.cardMap.get(id);
    if (!c) throw new Error('CARD_NOT_FOUND:' + id);
    return c;
  }
  powerOf(c) { return this.revealed.get(c.id) ?? c.power; }
  isRevealed(c) { return this.revealed.has(c.id); }
  handIds(seat) { return this.hands[seat].map(c => c.id); }
  handMain(seat) { return this.hands[seat].filter(c => isMain(c) || this.isRevealed(c)); }
  handScoring(seat) { return this.hands[seat].filter(c => c.points > 0); }
  handSub(seat) { return this.hands[seat].filter(c => !(isMain(c) || this.isRevealed(c))); }
  // 亮番改变这一副的跟牌类别，不改原始牌面。
  follow(c) { return isMain(c) || this.isRevealed(c) ? null : followSuit(c); }
  handFollow(seat, cat) { return this.hands[seat].filter(c => this.follow(c) === cat); }

  legalReveals(seat=this.currentSeat) { return revealChoices(this,seat); }
  reveal(seat,cardIds){
    // 兼容单机版和按座位驱动的旧模拟器。联网端按登录席位提交。
    if(arguments.length===1 && typeof seat!=='number'){cardIds=seat;seat=this.currentSeat;}
    submitReveal(this,seat,cardIds);
  }
  buryReveal(ids){
    supplement(this,ids);
  }

  enterTribute() {
    this.phase = 'tribute';
    // 只在真实跨副结算后使用原庄。首副 / 独立测试没有前一副。
    const d = this.roundNo > 1 ? this.previousDealerIndex : this.dealerIndex;
    const mate = (d + 2) % 4;
    const takerOrder = [0, 1, 2, 3].filter(s => this.players[s].team !== this.players[d].team)
      .sort((a, b) => ((d - a + 4) % 4) - ((d - b + 4) % 4));
    const pairs = this.tributePlan === 'double'
      ? [{ giver:d, taker:takerOrder[0] }, { giver:mate, taker:takerOrder[1] }]
      : [{ giver:d, taker:takerOrder[0] }];
    this.tributeState = { pairs, pairIdx: 0, step: 'give' };
    this.currentSeat = pairs[0].giver;
  }

  tributeGive() {
    if (this.phase !== 'tribute' || !this.tributeState) throw new Error('BAD_PHASE');
    const st = this.tributeState;
    if (st.step !== 'give') throw new Error('NOT_GIVE_STEP');
    const p = st.pairs[st.pairIdx];
    if (this.currentSeat !== p.giver) throw new Error('NOT_YOUR_TURN');
    const hand = this.hands[p.giver];
    const best = highestTribute(this, p.giver, false);
    this.hands[p.giver] = hand.filter(c => c !== best);
    this.hands[p.taker].push(best);
    this.tributed.add(best.id);
    this.lastGive = { from: p.giver, to: p.taker, cardId: best.id };
    st.step = 'take';
    this.currentSeat = p.taker;
  }

  tributeTake(cardId) {
    if (this.phase !== 'tribute' || !this.tributeState) throw new Error('BAD_PHASE');
    const st = this.tributeState;
    if (st.step !== 'take') throw new Error('NOT_TAKE_STEP');
    const p = st.pairs[st.pairIdx];
    if (this.currentSeat !== p.taker) throw new Error('NOT_YOUR_TURN');
    const card = this.cardById(cardId);
    if (this.hands[p.taker].indexOf(card) < 0) throw new Error('CARD_NOT_IN_HAND');
    const mains = this.handMain(p.taker);
    if (mains.length > 0 && !(isMain(card) || this.isRevealed(card))) throw new Error('NEED_MAIN_CARD');
    this.hands[p.taker] = this.hands[p.taker].filter(c => c !== card);
    this.hands[p.giver].push(card);
    this.tributed.add(card.id);
    st.pairIdx++;
    if (st.pairIdx >= st.pairs.length) this.enterBury();
    else { st.step = 'give'; this.currentSeat = st.pairs[st.pairIdx].giver; }
  }

  // ---------- 埋底 ----------
  enterBury() {
    this.phase = 'bury';
    this.currentSeat = this.dealerIndex;
    this.hands[this.dealerIndex] = this.hands[this.dealerIndex].concat(this.bottom);
    this.bottom = [];
    if (this.hands[this.dealerIndex].filter(c => c.points === 0).length < 6) {
      this.startRound({ redeal: true });
    }
  }

  bury(cardIds) {
    if (this.phase !== 'bury') throw new Error('BAD_PHASE');
    if (this.currentSeat !== this.dealerIndex) throw new Error('NOT_YOUR_TURN');
    if (!Array.isArray(cardIds) || cardIds.length !== 6 || new Set(cardIds).size !== 6) throw new Error('BURY_NEED_6');
    const cards = cardIds.map(id => this.cardById(id));
    if (!cards.every(c => this.hands[this.dealerIndex].includes(c))) throw new Error('CARD_NOT_IN_HAND');
    if (cards.some(c => c.points > 0)) throw new Error('BURY_NO_POINTS');
    this.bottom = cards;
    this.buriedBy = 'manual';
    this.hands[this.dealerIndex] = this.hands[this.dealerIndex].filter(c => !cards.includes(c));
    this.startTrick(this.dealerIndex);
  }

  // ---------- 打牌 ----------
  startTrick(leader) {
    this.phase = 'trick';
    this.trick = { leaderSeat: leader, dimension: null, plays: [], winnerSeat: null, pointsWon: 0 };
    this.currentSeat = leader;
  }

  hasTributed(cards) { return cards.some(c => this.tributed.has(c.id)); }
  leadLegal(cardIds) {
    const cards = cardIds.map(id => this.cardById(id));
    const n = cards.length;
    if (!n || new Set(cardIds).size !== n) return { ok: false, reason: 'BAD_LEAD' };
    if (n === 1) return { ok: true, dimension: 'single' };
    if (n === 4 && !this.hasTributed(cards) && sameRank(cards)) return { ok: true, dimension: cards[0].rank === '4' ? 'four_clear' : 'true_kong' };
    if (!this.hasTributed(cards) && isFakeKong(cards)) return { ok: true, dimension: 'fake_kong' };
    return checkThrow(this,cards);
  }

  responseLegal(cardIds) {
    const t = this.trick;
    if (!t || !t.dimension || t.plays.length === 0) return false;
    if (cardIds.length === 0) return false;
    const cards = cardIds.map(id => this.cardById(id));
    const handSet = new Set(this.handIds(this.currentSeat));
    if (cardIds.length !== new Set(cardIds).size) return false;
    for (const id of cardIds) if (!handSet.has(id)) return false;
    const dim = t.dimension;
    if (dim === 'single') {
      if (cards.length !== 1) return false;
      return this.singleResponseOk(cards[0], this.cardById(t.plays[0].cardIds[0]));
    }
    if (dim === 'throw') {
      const n = t.plays[0].cardIds.length;
      if (this.hands[this.currentSeat].length < n) return cards.length === this.hands[this.currentSeat].length;
      if (cards.length !== n) return false;
      return this.throwResponseOk(cards);
    }
    if (dim === 'fake_kong') {
      if (cards.length === 4 && sameRank(cards) && !this.hasTributed(cards)) return true;
      if (this.hands[this.currentSeat].length < 4) return cards.length === this.hands[this.currentSeat].length;
      if (cards.length !== 4) return false;
      const handSub = this.handSub(this.currentSeat).length;
      const respSub = cards.filter(c => !(isMain(c) || this.isRevealed(c))).length;
      return handSub >= 4 ? respSub === 4 : respSub === handSub;
    }
    if (dim === 'true_kong') return cards.length === Math.min(4, this.hands[this.currentSeat].length);
    if (dim === 'four_clear') return this.fourClearOk(cards);
    return false;
  }

  // 跟四清必须等张。无分牌才可以用整杠替代，含分的主牌只计入分牌层。
  fourClearOk(cards) {
    if (cards.length !== 4) return false;
    const hand = this.hands[this.currentSeat];
    if (!hand.some(c => c.points) && !this.hasTributed(cards) && (sameRank(cards) || isFakeKong(cards))) return true;
    const priority = c => c.points || (isMain(c) || this.isRevealed(c) ? 1 : 0);
    const lowest = Math.min(...cards.map(priority));
    return hand.every(c => priority(c) <= lowest || cards.includes(c));
  }

  singleResponseOk(card, lead) {
    const cat = this.follow(lead) ?? 'main';
    if (cat === 'main') {
      if (this.handMain(this.currentSeat).length > 0) return isMain(card) || this.isRevealed(card);
      return true;
    }
    if (this.handFollow(this.currentSeat, cat).length > 0) return this.follow(card) === cat;
    return true;
  }

  throwResponseOk(cards) {
    const leadCards = this.trick.plays[0].cardIds.map(id => this.cardById(id));
    const leadFollow = this.follow(leadCards[0]);
    const isSuitThrow = leadFollow !== null && leadCards.every(c => this.follow(c) === leadFollow);
    const isMainThrow = !isSuitThrow && leadCards.every(c => isMain(c) || this.isRevealed(c));
    if (isMainThrow) {
      const need = Math.min(this.handMain(this.currentSeat).length, cards.length);
      const have = cards.filter(c => isMain(c) || this.isRevealed(c)).length;
      return have === need;
    }
    const need = Math.min(this.handFollow(this.currentSeat, leadFollow).length, cards.length);
    const have = cards.filter(c => this.follow(c) === leadFollow).length;
    return have === need;
  }

  legalPlays({ includeThrows = true } = {}) {
    if (this.phase !== 'trick' || !this.trick) return [];
    const t = this.trick;
    const seat = this.currentSeat;
    const hand = this.hands[seat];
    if (t.plays.length === 0 || t.plays.length === 4) {
      const out = [];
      for (const c of hand) out.push({ cardIds: [c.id], dimension: 'single' });
      const q = hand.find(c => c.id === 'spade_Q');
      if (q) {
        const byRank = {};
        for (const c of hand) if (c.rank !== 'Q') (byRank[c.rank] ||= []).push(c);
        for (const list of Object.values(byRank)) {
          if (list.length < 3) continue;
          for (const three of combosOf(list, 3)) out.push({ cardIds: [q.id, ...three.map(c => c.id)], dimension: 'fake_kong' });
        }
      }
      const byRank = {};
      for (const c of hand) (byRank[c.rank] ||= []).push(c);
      for (const list of Object.values(byRank)) {
        if (list.length === 4) out.push({ cardIds: list.map(c => c.id), dimension: list[0].rank === '4' ? 'four_clear' : 'true_kong' });
      }
      return leadChoices(this,out,includeThrows);
    }
    const dim = t.dimension;
    const out = [];
    if (dim === 'single') {
      const lead = this.cardById(t.plays[0].cardIds[0]);
      for (const c of hand) if (this.singleResponseOk(c, lead)) out.push({ cardIds: [c.id], dimension: 'single' });
    } else if (dim === 'throw') {
      const n = t.plays[0].cardIds.length;
      if (hand.length < n) out.push({ cardIds: hand.map(c => c.id), dimension: 'throw' });
      else for (const comb of combosOf(hand, n)) if (this.throwResponseOk(comb)) out.push({ cardIds: comb.map(c => c.id), dimension: 'throw' });
    } else if (dim === 'fake_kong') {
      if (hand.length < 4) out.push({ cardIds: hand.map(c => c.id), dimension: 'fake_kong' });
      else for (const comb of combosOf(hand, 4)) if (this.responseLegal(comb.map(c => c.id))) out.push({ cardIds: comb.map(c => c.id), dimension: 'fake_kong' });
    } else if (dim === 'true_kong') {
      if (hand.length < 4) out.push({ cardIds: hand.map(c => c.id), dimension: 'true_kong' });
      else for (const comb of combosOf(hand, 4)) out.push({ cardIds: comb.map(c => c.id), dimension: 'true_kong' });
    } else if (dim === 'four_clear') {
      for (const comb of combosOf(hand, 4)) {
        if (this.fourClearOk(comb)) out.push({ cardIds: comb.map(c => c.id), dimension: 'four_clear' });
      }
    }
    return dedupe(out);
  }

  playHints(choices = this.legalPlays()) {
    if (this.phase !== 'trick' || !this.trick) return null;
    const t = this.trick;
    const seat = this.currentSeat;
    if (t.plays.length === 0 || t.plays.length === 4) {
      const allowed = new Set();
      for (const p of choices) for (const id of p.cardIds) allowed.add(id);
      return { count: null, allowed: [...allowed], dimension: 'lead' };
    }
    const dim = t.dimension;
    if (dim === 'single') return { count: 1, allowed: choices.map(p => p.cardIds[0]), dimension: 'single' };
    if (dim === 'throw') return { count: Math.min(t.plays[0].cardIds.length, this.hands[seat].length), allowed: [...new Set(choices.flatMap(p => p.cardIds))], dimension: 'throw' };
    if (dim === 'fake_kong') return { count: Math.min(4, this.hands[seat].length), allowed: [...new Set(choices.flatMap(p => p.cardIds))], dimension: 'fake_kong' };
    if (dim === 'true_kong') return { count: Math.min(4, this.hands[seat].length), allowed: this.handIds(seat), dimension: 'true_kong' };
    if (dim === 'four_clear') {
      return { count: 4, allowed: [...new Set(choices.flatMap(p => p.cardIds))], dimension: 'four_clear' };
    }
    return null;
  }

  play(cardIds) {
    if (this.phase !== 'trick' || !this.trick) throw new Error('BAD_PHASE');
    const newTrick = this.trick.plays.length === 4;
    if (!Array.isArray(cardIds) || (!cardIds.length && (newTrick || !this.trick.plays.length))) throw new Error('BAD_PLAY');
    if (new Set(cardIds).size !== cardIds.length) throw new Error('BAD_CARDS');
    const seat = this.currentSeat;
    let ids = cardIds.slice();
    const handSet = new Set(this.handIds(seat));
    for (const id of ids) if (!handSet.has(id)) throw new Error('CARD_NOT_IN_HAND');
    if (newTrick || this.trick.plays.length === 0) {
      ids = commitLead(this, ids, newTrick);
    } else {
      if (!this.responseLegal(ids)) throw new Error('ILLEGAL_RESPONSE');
    }
    this.trick.plays.push({ seat, cardIds: ids });
    this.advance();
  }

  advance() {
    while (this.trick.plays.length < 4) {
      const last = this.trick.plays[this.trick.plays.length - 1];
      const next = (last.seat + 3) % 4;
      if (this.hands[next].length === 0) this.trick.plays.push({ seat: next, cardIds: [] });
      else { this.currentSeat = next; return; }
    }
    this.resolveTrick();
  }

  resolveTrick() {
    const t = this.trick;
    const dim = t.dimension;
    const plays = t.plays;
    let winnerSeat;
    if (dim === 'four_clear') winnerSeat = plays[0].seat;
    else if (dim === 'fake_kong' || dim === 'true_kong') winnerSeat = this.resolveKong(plays);
    else if (dim === 'throw') winnerSeat = this.resolveThrow(plays);
    else winnerSeat = this.resolveSingle(plays);
    let pts = 0;
    for (const p of plays) for (const id of p.cardIds) pts += this.cardById(id).points;
    this.scores[winnerSeat % 2] += pts;
    t.winnerSeat = winnerSeat;
    t.pointsWon = pts;
    for (const p of plays) this.hands[p.seat] = this.hands[p.seat].filter(c => !p.cardIds.includes(c.id));
    this.currentSeat = winnerSeat;
    if (this.hands.every(h => h.length === 0)) this.finishRound();
  }

  resolveSingle(plays) {
    const lead = this.cardById(plays[0].cardIds[0]);
    const cat = this.follow(lead) ?? 'main';
    let best = null;
    plays.forEach((p, i) => {
      if (p.cardIds.length === 0) return;
      const c = this.cardById(p.cardIds[0]);
      let key;
      if (isMain(c) || this.isRevealed(c)) key = 2;
      else if (cat !== 'main' && this.follow(c) === cat) key = 1;
      else key = 0;
      const pw = this.powerOf(c);
      if (!best || key > best.key || (key === best.key && pw > best.pw)) best = { i, key, pw };
    });
    return plays[best.i].seat;
  }

  resolveThrow(plays) {
    let best = null;
    plays.forEach((p, i) => {
      if (p.cardIds.length === 0) return;
      let mx = -1;
      for (const id of p.cardIds) mx = Math.max(mx, this.powerOf(this.cardById(id)));
      if (!best || mx > best.mx) best = { i, mx };
    });
    return plays[best.i].seat;
  }

  resolveKong(plays) {
    const kongs = plays.map((p, i) => {
      const cards = p.cardIds.map(id => this.cardById(id));
      return sameRank(cards) && cards.length === 4 && !this.hasTributed(cards) ? { i, rank: cards[0].rank } : null;
    }).filter(Boolean);
    if (kongs.length === 0) return plays[0].seat;
    let best = kongs[0];
    for (const k of kongs) if (TRUE_KONG_RANK_VALUE[k.rank] > TRUE_KONG_RANK_VALUE[best.rank]) best = k;
    return plays[best.i].seat;
  }

  finishRound() {
    const dealerTeam = this.dealerIndex % 2;
    const x = this.scores[1 - dealerTeam];
    let dealerStay, newDealerIndex, tribute, streak;
    if (x < 40) {
      dealerStay = true;
      streak = this.streak + 1;
      newDealerIndex = streak >= 3 ? (this.dealerIndex + 2) % 4 : this.dealerIndex;
      if (newDealerIndex !== this.dealerIndex) streak = 0;
      tribute = 'none';
    } else {
      dealerStay = false;
      streak = 0;
      newDealerIndex = (this.dealerIndex + 3) % 4;
      tribute = x >= 80 ? 'double' : x >= 60 ? 'single' : 'none';
    }
    this.result = {
      previousDealerIndex: this.dealerIndex,
      scores: this.scores.slice(),
      x,
      dealerStay,
      newDealerIndex,
      tribute,
      streak,
      rebellion: this.rebellion,
    };
    this.phase = 'round_end';
  }

  state() {
    const hands = this.hands.map(h => h.slice());
    return {
      phase: this.phase,
      roundNo: this.roundNo,
      dealerIndex: this.dealerIndex,
      currentSeat: this.currentSeat,
      streak: this.streak,
      rebellion: this.rebellion,
      redealCount: this.redealCount,
      reveals:this.reveals.map(r=>({...r,cardIds:r.cardIds.slice()})),
      players: this.players.map(p => ({ ...p })),
      seats: this.players.map(p => ({ ...p })),
      hands,
      handCounts: hands.map(h => h.length),
      bottom: this.bottom ? this.bottom.map(c => ({ ...c })) : [],
      buriedBy: this.buriedBy,
      revealed: [...this.revealed.entries()].map(([id, power]) => ({ id, power })),
      effectiveReveal: this.effectiveReveal ? { ...this.effectiveReveal, cardIds: this.effectiveReveal.cardIds.slice() } : null,
      tributePlan: this.tributePlan,
      tributeState: this.tributeState ? JSON.parse(JSON.stringify(this.tributeState)) : null,
      lastGive: this.lastGive ? { ...this.lastGive } : null,
      scores: this.scores.slice(),
      trick: this.trick ? {
        leaderSeat: this.trick.leaderSeat,
        dimension: this.trick.dimension,
        throwFailed: !!this.trick.throwFailed,
        plays: this.trick.plays.map(p => ({ seat: p.seat, cardIds: p.cardIds.slice(), cards: p.cardIds.map(id => ({ ...this.cardById(id) })) })),
        winnerSeat: this.trick.winnerSeat,
        pointsWon: this.trick.pointsWon || 0,
      } : null,
      result: this.result ? { ...this.result, scores: this.result.scores.slice() } : null,
      revealOrder: this.revealOrder ? this.revealOrder.slice() : null,
      revealIdx: this.revealIdx,
      revealDone:this.revealDone.slice(),
      revealCards:Object.fromEntries(this.reveals.map(r=>[r.seat,this.reveals.filter(x=>x.seat===r.seat).flatMap(x=>x.cardIds)])),
    };
  }
}

export function combosOf(arr, k) {
  const out = [];
  if (k < 0 || k > arr.length) return out;
  const idx = [];
  for (let i = 0; i < k; i++) idx.push(i);
  while (true) {
    out.push(idx.map(i => arr[i]));
    let p = k - 1;
    while (p >= 0 && idx[p] === arr.length - k + p) p--;
    if (p < 0) break;
    idx[p]++;
    for (let q = p + 1; q < k; q++) idx[q] = idx[q - 1] + 1;
  }
  return out;
}

export function dedupe(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const key = item.cardIds.slice().sort().join(',');
    if (!seen.has(key)) { seen.add(key); out.push(item); }
  }
  return out;
}