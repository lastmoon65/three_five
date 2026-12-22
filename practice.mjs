// 只用于本机练习。陪练和网页使用相同的 WS 接口，仅依据自己的快照行动。
import WebSocket from 'ws';

export function fillPracticeTable(port, roomId, accounts) {
  for (const { username, password } of accounts) {
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws');
    let timer;
    function send(type, data) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, data }));
    }
    ws.once('open', () => send('auth', { username, password }));
    ws.on('error', () => ws.terminate());
    ws.on('close', () => clearTimeout(timer));
    ws.on('message', (raw) => {
      const { type, data: s } = JSON.parse(raw);
      if (type === 'auth_ok') send('join_room', { roomId });
      if (
        type === 'room_updated' &&
        s.phase === 'waiting' &&
        !s.seats.find((p) => p?.userId === username)?.ready
      ) {
        send('ready', { ready: true });
      }
      if (
        ['room_dissolved', 'kicked'].includes(type) ||
        (type === 'error' && s.code === 'ROOM_NOT_FOUND')
      )
        ws.close();
      if (type !== 'game_state') return;
      clearTimeout(timer);
      if (
        s.paused ||
        (s.phase === 'reveal' ? s.revealDone[s.me] : s.currentSeat !== s.me) ||
        s.phase === 'round_end'
      )
        return;
      timer = setTimeout(
        () => {
          const seq = s.seq;
          if (s.phase === 'reveal') send('reveal', { cardIds: null, seq, deal: s.deal });
          if (s.phase === 'tribute') {
            const give = s.tributeState.step === 'give';
            send(give ? 'tribute_give' : 'tribute_take', {
              cardId: (give ? s.giveOptions : s.takeOptions)[0],
              seq,
            });
          }
          if (s.awaitAutoBury) return send('reveal', { deal: s.deal, extra: true, cardIds: null, seq });
          if (s.phase === 'bury')
            send('bury', {
              cardIds: s.myHand
                .filter((c) => !c.points)
                .slice(0, 6)
                .map((c) => c.id),
              seq,
            });
          if (s.phase === 'trick' && s.legalPlays.length)
            send('play', { cardIds: s.legalPlays[0].cardIds, seq });
        },
        s.trick?.winnerSeat != null || (!s.trick?.plays?.length && s.lastTrick) ? 2100 : 880,
      );
    });
  }
}
