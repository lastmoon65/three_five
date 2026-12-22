import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../game/game.mjs';

function seeded(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

test('500 副固定种子混合打法，每墩等张，动作可执行，牌与分守恒', (t) => {
  const coverage = {};
  for (let seed = 1; seed <= 100; seed++) {
    const rng = seeded(seed === 1 ? 143 : Math.imul(seed, 0x9e3779b1));
    const game = new Game(['甲', '乙', '丙', '丁'], rng);
    for (let round = 1; round <= 5; round++) {
      game.startRound();
      const tag = 'seed=' + seed + ' round=' + round;
      for (let i = 0; i < 4; i++) {
        const reveal = game.legalReveals()[0];
        game.reveal(reveal && rng() > 0.3 ? reveal.cardIds : null);
      }
      while (game.phase === 'tribute') {
        game.tributeGive();
        const pool = game.handMain(game.currentSeat);
        game.tributeTake((pool[0] || game.hands[game.currentSeat][0]).id);
      }
      if(game.awaitAutoBury)game.finishAutoBury();
      if (game.phase === 'bury') {
        const candidates = game.hands[game.currentSeat].filter((c) => !c.points);
        const keepFour = candidates.filter((c) => c.rank === '4').length === 4;
        game.bury(
          candidates
            .filter((c) => !keepFour || c.rank !== '4')
            .slice(-6)
            .map((c) => c.id),
        );
      }
      const used = new Set(game.bottom.map((c) => c.id));
      assert.equal(used.size, 6, tag);
      let actions = 0;
      while (game.phase === 'trick') {
        const options = game.legalPlays();
        assert.ok(++actions <= 48 && options.length, tag);
        const special = options.find((p) =>
          ['four_clear', 'true_kong', 'fake_kong'].includes(p.dimension),
        );
        const play = special || options[Math.floor(rng() * options.length)];
        coverage[play.dimension] = (coverage[play.dimension] || 0) + 1;
        for (const id of play.cardIds) {
          assert.equal(used.has(id), false, tag);
          used.add(id);
        }
        game.play(play.cardIds);
        if (game.trick.winnerSeat != null)
          assert.equal(new Set(game.hands.map((h) => h.length)).size, 1, tag);
      }
      assert.equal(game.phase, 'round_end', tag);
      assert.equal(used.size, 54, tag);
      assert.equal(game.scores[0] + game.scores[1], 100, tag);
    }
  }
  for (const dim of ['four_clear', 'single', 'throw', 'true_kong', 'fake_kong'])
    assert.ok(coverage[dim], dim);
  t.diagnostic(JSON.stringify(coverage));
});
