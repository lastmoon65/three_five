// net-server.mjs — 红心对决 联网版服务（M1 鉴权 + M2 房间）
import http from 'node:http';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { loadConfig } from './config.mjs';
import { fillPracticeTable } from './practice.mjs';
import { Game6 } from './game/game6.mjs';
import { Game } from './game/game.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export async function startNetServer(options = {}) {
  const { port = 8090, staticRoot, heartbeatMs = 30000, rng } = options;
  const { accounts, host = '127.0.0.1', practice = false } = options.accounts ? options : loadConfig();
  if (practice && host !== '127.0.0.1') throw new Error('试玩仅限本机');
  const roster = practice
    ? [
        ...accounts,
        ...['柠檬', '蓝莓'].map((nickname, i) => ({
          nickname,
          username: 'practice' + (4 + i),
          password: crypto.randomUUID(),
        })),
      ]
    : accounts;
  const NICK = new Map(roster.map((a) => [a.username, a.nickname || a.username]));
  const nick = (seat) => NICK.get(seat?.username) || '玩家';
  const root = normalize(staticRoot || join(fileURLToPath(new URL('.', import.meta.url)), 'public-net'));
  const passwords = new Map(roster.map((a) => [a.username, a.password]));
  const sessions = new Map(); // username -> { token, ws|null }
  const tokens = new Map(); // token -> username
  const rooms = new Map(); // roomId -> room
  const userRoom = new Map(); // username -> roomId

  const server = http.createServer(async (req, res) => {
    try {
      let path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (path === '/mode.json') {
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ practice }));
        return;
      }
      if (path === '/') path = '/index.html';
      const file = normalize(join(root, path.slice(1)));
      if (!/^\/[a-zA-Z0-9._-]+\.(?:html|js|css|svg|png|ico)$/.test(path)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const data = await readFile(file);
      res.writeHead(200, {
        'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
      });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not Found');
    }
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }
  }, heartbeatMs);
  heartbeat.unref?.();

  function send(ws, obj) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
  }
  function err(ws, code, message) {
    send(ws, { type: 'error', data: { code, message } });
  }
  function broadcastPresence() {
    const online = [...sessions.entries()]
      .filter(([, s]) => s.ws)
      .map(([u]) => u)
      .sort();
    const msg = JSON.stringify({ type: 'presence', data: { online } });
    for (const { ws } of sessions.values()) if (ws?.readyState === 1) ws.send(msg);
  }

  /* ---------- 房间 ---------- */
  function seatDTO(room, seat) {
    if (!seat) return null;
    const s = sessions.get(seat.username);
    return {
      seatId: seat.seatId,
      userId: seat.username,
      nickname: NICK.get(seat.username) || seat.username,
      ready: seat.ready,
      connected: !!(s && s.ws),
      isHost: room.hostSeatId === seat.seatId,
    };
  }
  function roomDTO(room) {
    return {
      roomId: room.roomId,
      phase: room.phase,
      mode: room.mode,
      hostSeatId: room.hostSeatId,
      seats: room.seats.map((s) => seatDTO(room, s)),
    };
  }
  function broadcastRoom(room) {
    const dto = roomDTO(room);
    for (const seat of room.seats) {
      if (!seat) continue;
      const s = sessions.get(seat.username);
      if (s && s.ws) send(s.ws, { type: 'room_updated', data: dto });
    }
  }
  function genRoomId() {
    let id;
    do {
      id = String(Math.floor(100000 + Math.random() * 900000));
    } while (rooms.has(id));
    return id;
  }
  function dissolveRoom(room, reason) {
    rooms.delete(room.roomId);
    for (const seat of room.seats) if (seat) userRoom.delete(seat.username);
    for (const seat of room.seats) {
      if (!seat) continue;
      const s = sessions.get(seat.username);
      if (s && s.ws) send(s.ws, { type: 'room_dissolved', data: { roomId: room.roomId, reason } });
    }
  }
  function leaveRoom(username) {
    const roomId = userRoom.get(username);
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) {
      userRoom.delete(username);
      return;
    }
    const idx = room.seats.findIndex((s) => s && s.username === username);
    userRoom.delete(username);
    if (idx < 0) return;
    if (room.hostSeatId === idx) {
      dissolveRoom(room, 'HOST_LEFT');
      return;
    }
    room.seats[idx] = null;
    send(sessions.get(username)?.ws, { type: 'room_left', data: { roomId } });
    broadcastRoom(room);
  }

  /* ---------- 对局 ---------- */
  function pausedPlayer(room) {
    if (!room?.game || room.game.phase === 'round_end') return null;
    return room.seats.find((seat) => !sessions.get(seat.username)?.ws) || null;
  }
  function advanceTribute(g) {
    if (g.phase !== 'tribute' || g.tributeState?.step !== 'give') return;
    if (!g.legalTributeGives) return g.tributeGive();
    const choices = g.legalTributeGives(g.currentSeat);
    if (choices.length === 1) g.tributeGive(choices[0].id);
  }
  function dealKey(g) {
    return g.roundNo + '.' + (g.redealCount || 0);
  }
  function buildGameState(room, seatIdx, seq, s) {
    const g = room.game;
    if (!g) return null;
    // Legacy clients may still use the first unanswered seat as a hint.
    const revealActor = s.phase === 'reveal' ? g.currentSeat : null;
    const revealOptions = g.legalReveals(seatIdx);
    const publicCard = (c) => ({
      ...c,
      power: g.powerOf(c),
      fan: g.isRevealed(c) ? (c.rank === '3' ? 'san' : 'wu') : null,
    });
    const publicTrick = (t) =>
      t && { ...t, plays: t.plays.map((p) => ({ ...p, cards: p.cards.map(publicCard) })) };
    const giveOptions =
      s.phase === 'tribute' && s.tributeState.step === 'give' && s.currentSeat === seatIdx
        ? g.legalTributeGives(seatIdx).map((c) => c.id)
        : [];
    let takeOptions = [];
    if (
      s.phase === 'tribute' &&
      s.tributeState &&
      s.tributeState.step === 'take' &&
      s.currentSeat === seatIdx
    ) {
      const mains = g.handMain(seatIdx);
      takeOptions = (
        g.legalTributeTakes ? g.legalTributeTakes(seatIdx) : mains.length ? mains : s.hands[seatIdx]
      ).map((c) => c.id);
    }
    let lastGive = null;
    if (s.lastGive) {
      const card = g.cardById(s.lastGive.cardId);
      lastGive = { from: s.lastGive.from, to: s.lastGive.to };
      if (seatIdx === s.lastGive.from || seatIdx === s.lastGive.to) lastGive.card = { ...card };
    }
    const trick = publicTrick(s.trick);
    let playHints = null;
    let legalPlays = [];
    const kongPlays = [];
    if (s.phase === 'trick' && s.currentSeat === seatIdx) {
      legalPlays = g.legalPlays();
      playHints = g.playHints(legalPlays);
      const seen = new Set();
      for (const p of legalPlays) {
        const cards = p.cardIds.map((id) => g.cardById(id));
        if (g.hasTributed(cards) || (room.mode === 'p6' && !g.comboDimension(cards))) continue;
        const isKong =
          cards.length === 4 &&
          (cards.every((c) => c.rank === cards[0].rank) ||
            (playHints.dimension === 'lead' && p.dimension === 'fake_kong') ||
            (p.dimension === 'four_clear' && g.comboDimension?.(cards) === 'fake_kong'));
        if (!isKong) continue;
        const key = p.cardIds.slice().sort().join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        const label =
          cards.length === 4 && cards.every((c) => c.rank === cards[0].rank)
            ? p.dimension === 'four_clear' && playHints.dimension === 'lead'
              ? '四清'
              : '真杠' + cards[0].rank
            : '假杠';
        kongPlays.push({ cardIds: p.cardIds.slice(), dimension: p.dimension, label });
      }
    }
    let message;
    if (s.phase === 'reveal') {
      message = g.revealDone[seatIdx] ? '已提交，等待其他玩家' : '请选择亮番或跳过';
    } else if (s.phase === 'tribute') {
      const st = s.tributeState;
      if (st && st.step === 'take') {
        const who = nick(room.seats[s.currentSeat]);
        message = s.currentSeat === seatIdx ? '轮到你了：退一张主牌' : '等待 ' + who + ' 退贡';
      } else message = '进贡：上一副输家给出最大牌';
    } else if (s.phase === 'bury') {
      message = s.currentSeat === seatIdx ? '庄家选 6 张无分牌扣底（底牌将公开）' : '等待庄家埋底';
    } else if (s.phase === 'trick') {
      if (s.trick && s.trick.winnerSeat != null) {
        const who = nick(room.seats[s.trick.winnerSeat]);
        message = who + ' 赢得本墩' + (s.trick.pointsWon ? '，得 ' + s.trick.pointsWon + ' 分' : '');
      } else if (s.currentSeat === seatIdx) {
        message = '轮到你了：出牌';
      } else {
        const who = nick(room.seats[s.currentSeat]);
        message = '等待 ' + who + ' 出牌';
      }
    } else if (s.phase === 'round_end') {
      const r = s.result;
      if (r) {
        const dTeam = s.dealerIndex % 2;
        message =
          '庄家方 ' +
          r.scores[dTeam] +
          ' 分，闲家方 ' +
          r.scores[1 - dTeam] +
          ' 分 · ' +
          (r.dealerStay ? '庄家守庄（连庄）' : '闲家得分达标，换庄') +
          (r.tribute !== 'none' ? ' · 下一副进贡：' + r.tribute : ' · 下一副无进贡');
      } else message = '本副结算';
    } else {
      message = '阶段：' + s.phase;
    }
    const offline = pausedPlayer(room);
    if (offline) message = nick(offline) + ' 已离线，本副暂停，等待重连';
    return {
      roomId: room.roomId,
      seq,
      mode: room.mode,
      paused: !!offline,
      lastTrick: publicTrick(s.lastTrick || room.lastTrick || null),
      handAlreadyUpdated: room.mode === 'p6',
      reveals: g.reveals.map((r) => ({ ...r, cards: r.cardIds.map((id) => publicCard(g.cardById(id))) })),
      deal: dealKey(g),
      revealDone: g.revealDone.slice(),
      tributeOutcome: g.tributeOutcome,
      awaitAutoBury: !!g.awaitAutoBury,
      rebellionLevel: g.rebellionLevel,
      redealCount: s.redealCount || 0,
      giveOptions,
      phase: s.phase,
      roundNo: s.roundNo,
      dealerIndex: s.dealerIndex,
      currentSeat: s.currentSeat,
      me: seatIdx,
      revealActor,
      revealStep: Math.min(room.seats.length, s.revealIdx + 1),
      seats: roomDTO(room).seats,
      handCounts: s.handCounts,
      myHand: s.hands[seatIdx].map(publicCard),
      revealed: s.revealed.map((r) => ({ ...r })),
      effectiveReveal: s.effectiveReveal
        ? { ...s.effectiveReveal, cardIds: s.effectiveReveal.cardIds.slice() }
        : null,
      rebellion: s.rebellion,
      tributePlan: s.tributePlan,
      tributeState: s.tributeState ? JSON.parse(JSON.stringify(s.tributeState)) : null,
      lastGive,
      takeOptions,
      scores: s.scores.slice(),
      bottom:
        (s.phase === 'trick' || s.phase === 'round_end') && s.bottom ? s.bottom.map(publicCard) : [],
      revealOptions,
      trick,
      playHints,
      legalPlays,
      kongPlays,
      result: s.result ? { ...s.result, scores: s.result.scores.slice() } : null,
      message,
    };
  }
  function broadcastGameState(room) {
    const seq = ++room.seq;
    const snapshot = room.game.state();
    if (snapshot.phase === 'reveal') {
      room.lastTrick = null;
      if (room.deal !== dealKey(room.game)) {
        room.deal = dealKey(room.game);
        room.revealStart = seq;
      }
    }
    if (snapshot.trick?.winnerSeat != null) room.lastTrick = snapshot.trick;
    room.seats.forEach((seat) => {
      if (!seat) return;
      const s = sessions.get(seat.username);
      if (s && s.ws) {
        const gs = buildGameState(room, seat.seatId, seq, snapshot);
        if (gs) send(s.ws, { type: 'game_state', data: gs });
      }
    });
  }

  /* ---------- 鉴权 ---------- */
  function kick(username) {
    const old = sessions.get(username);
    if (old && old.ws) {
      send(old.ws, { type: 'kicked', data: { reason: 'NEW_SESSION' } });
      try {
        old.ws.close(4001, 'kicked');
      } catch {
        /* 忽略 */
      }
      old.ws = null;
    }
    if (old) tokens.delete(old.token);
  }
  function bind(ws, username) {
    const token = crypto.randomBytes(24).toString('hex');
    kick(username);
    sessions.set(username, { token, ws });
    tokens.set(token, username);
    return token;
  }
  // 登录/重连成功后：若该用户原本在房间，恢复席位并推送房间状态
  function afterAuth(ws, username) {
    ws._username = username;
    const roomId = userRoom.get(username);
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (room) {
      broadcastRoom(room);
      if (room.game) broadcastGameState(room);
    }
  }

  wss.on('connection', (ws) => {
    ws.on('error', () => ws.terminate());
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        err(ws, 'BAD_JSON');
        return;
      }
      if (!msg || typeof msg.type !== 'string' || !msg.type) {
        err(ws, 'BAD_MESSAGE');
        return;
      }
      const d = msg.data || {};
      const username = ws._username;

      if (msg.type === 'auth') {
        if (username) {
          err(ws, 'ALREADY_AUTHENTICATED', '已经登录');
          return;
        }
        let uname;
        if (practice && d.practice === true) uname = accounts[0].username;
        else if (typeof d.token === 'string' && d.token) uname = tokens.get(d.token);
        else if (
          typeof d.username === 'string' &&
          typeof d.password === 'string' &&
          passwords.has(d.username) &&
          passwords.get(d.username) === d.password
        )
          uname = d.username;
        if (!uname) {
          err(ws, 'AUTH_FAIL', d.token ? '登录已过期，请重新登录' : '用户名或密码错误');
          return;
        }
        const token = bind(ws, uname);
        send(ws, {
          type: 'auth_ok',
          data: {
            token,
            user: { username: uname, nickname: NICK.get(uname) },
            roomId: userRoom.get(uname) ?? null,
            practice,
          },
        });
        afterAuth(ws, uname);
        broadcastPresence();
        return;
      }

      if (!username || sessions.get(username)?.ws !== ws) {
        err(ws, 'AUTH_REQUIRED', '请先登录');
        return;
      }
      if (msg.type === 'logout') {
        if (userRoom.has(username)) {
          err(ws, 'ALREADY_IN_ROOM', '请先离开房间');
          return;
        }
        const session = sessions.get(username);
        tokens.delete(session.token);
        sessions.delete(username);
        send(ws, { type: 'logged_out' });
        ws.close();
        return;
      }
      const activeRoom = rooms.get(userRoom.get(username));
      if (
        ['play', 'reveal', 'tribute_take', 'tribute_give', 'bury', 'next_round'].includes(msg.type) &&
        activeRoom?.game
      ) {
        if (pausedPlayer(activeRoom)) {
          err(ws, 'GAME_PAUSED', '本副暂停，等待重连');
          return;
        }
        const concurrent =
          msg.type === 'reveal' &&
          activeRoom.game.phase === 'reveal' &&
          !d.extra &&
          d.deal === dealKey(activeRoom.game) &&
          Number.isInteger(d.seq) &&
          d.seq >= activeRoom.revealStart &&
          d.seq < activeRoom.seq;
        if (
          (msg.type === 'reveal' && d.deal != null && d.deal !== dealKey(activeRoom.game)) ||
          (d.seq != null && d.seq !== activeRoom.seq && !concurrent)
        ) {
          err(ws, 'STALE_STATE', '牌桌已更新，请重新确认');
          return;
        }
      }
      if (msg.type === 'create_room') {
        if (userRoom.has(username)) {
          err(ws, 'ALREADY_IN_ROOM', '你已在房间中');
          return;
        }
        const roomId = genRoomId();
        const mode = d.mode ?? 'p4';
        if (!['p4', 'p6'].includes(mode)) {
          err(ws, 'BAD_MODE', '请选择四人或六人');
          return;
        }
        const seats = Array(mode === 'p6' ? 6 : 4).fill(null);
        const room = { roomId, mode, phase: 'waiting', hostSeatId: 0, seats, game: null, seq: 0 };
        room.seats[0] = { seatId: 0, username, ready: false };
        rooms.set(roomId, room);
        if (practice && username === accounts[0].username)
          fillPracticeTable(server.address().port, roomId, roster.slice(1, seats.length));
        userRoom.set(username, roomId);
        send(ws, { type: 'room_updated', data: roomDTO(room) });
        return;
      }
      if (msg.type === 'join_room') {
        if (userRoom.has(username)) {
          err(ws, 'ALREADY_IN_ROOM', '你已在房间中');
          return;
        }
        const room = rooms.get(String(d.roomId || ''));
        if (!room) {
          err(ws, 'ROOM_NOT_FOUND', '房间不存在');
          return;
        }
        if (d.mode && d.mode !== room.mode) {
          err(ws, 'JOIN_MODE_MISMATCH', '房间模式不符，请切换人数');
          return;
        }
        if (room.phase !== 'waiting') {
          err(ws, 'ROOM_NOT_WAITING', '本局已开始，无法加入');
          return;
        }
        const idx = room.seats.findIndex((s) => !s);
        if (idx < 0) {
          err(ws, 'ROOM_FULL', '房间已满');
          return;
        }
        room.seats[idx] = { seatId: idx, username, ready: false };
        userRoom.set(username, room.roomId);
        broadcastRoom(room);
        return;
      }
      if (msg.type === 'ready') {
        const roomId = userRoom.get(username);
        const room = roomId && rooms.get(roomId);
        if (!room) {
          err(ws, 'NOT_IN_ROOM', '你不在房间中');
          return;
        }
        const seat = room.seats.find((s) => s && s.username === username);
        if (room.phase !== 'waiting') {
          err(ws, 'ROOM_NOT_WAITING', '对局中无法调整准备状态');
          return;
        }
        if (seat) seat.ready = typeof d.ready === 'boolean' ? d.ready : !seat.ready;
        broadcastRoom(room);
        return;
      }
      if (msg.type === 'leave_room') {
        if (!activeRoom) {
          err(ws, 'NOT_IN_ROOM', '你不在房间中');
          return;
        }
        if (
          activeRoom.phase === 'playing' &&
          activeRoom.seats[activeRoom.hostSeatId].username !== username
        ) {
          err(ws, 'ROOM_NOT_WAITING', '对局中席位已锁定');
          return;
        }
        leaveRoom(username);
        return;
      }
      if (msg.type === 'swap_seats') {
        const roomId = userRoom.get(username);
        const room = roomId && rooms.get(roomId);
        if (!room) {
          err(ws, 'NOT_IN_ROOM', '你不在房间中');
          return;
        }
        if (room.phase !== 'waiting') {
          err(ws, 'ROOM_NOT_WAITING', '游戏开始后不能换位');
          return;
        }
        const a = Number(d.a),
          b = Number(d.b);
        if (
          !Number.isInteger(a) ||
          !Number.isInteger(b) ||
          a < 0 ||
          a >= room.seats.length ||
          b < 0 ||
          b >= room.seats.length ||
          a === b
        ) {
          err(ws, 'BAD_SEATS', '座位参数错误');
          return;
        }
        if (a === room.hostSeatId || b === room.hostSeatId) {
          err(ws, 'HOST_FIXED', '房主座位固定');
          return;
        }
        if (room.mode === 'p4' && a + b !== 5) {
          err(ws, 'BAD_SEATS', '仅可互换 3 和 4 号位');
          return;
        }
        [room.seats[a], room.seats[b]] = [room.seats[b], room.seats[a]];
        if (room.seats[a]) room.seats[a].seatId = a;
        if (room.seats[b]) room.seats[b].seatId = b;
        broadcastRoom(room);
        return;
      }
      if (msg.type === 'start_game') {
        const roomId = userRoom.get(username);
        const room = roomId && rooms.get(roomId);
        if (!room) {
          err(ws, 'NOT_IN_ROOM', '你不在房间中');
          return;
        }
        if (room.phase !== 'waiting') {
          err(ws, 'ROOM_NOT_WAITING', '房间不在等待状态');
          return;
        }
        const hostSeat = room.seats[room.hostSeatId];
        if (!hostSeat || hostSeat.username !== username) {
          err(ws, 'NOT_HOST', '只有房主可以开始游戏');
          return;
        }
        const allOk = room.seats.every(
          (s) => s && s.ready && sessions.get(s.username) && sessions.get(s.username).ws,
        );
        if (!allOk) {
          err(ws, 'NOT_READY', '需要 ' + room.seats.length + ' 人在线且全部已准备');
          return;
        }
        const Engine = room.mode === 'p6' ? Game6 : Game;
        const game = new Engine(room.seats.map(nick), rng);
        game.startRound();
        room.game = game;
        room.phase = 'playing';
        broadcastRoom(room);
        broadcastGameState(room);
        return;
      }
      if (msg.type === 'reveal') {
        const roomId = userRoom.get(username);
        const room = roomId && rooms.get(roomId);
        if (!room || !room.game) {
          err(ws, 'NO_GAME', '游戏未开始');
          return;
        }
        const g = room.game;
        if (g.phase === 'bury') {
          if (d.extra === false || (d.cardIds == null && !(g.awaitAutoBury && d.extra))) {
            err(ws, 'BAD_PHASE', '初次亮牌已结束');
            return;
          }
          if (room.seats[g.dealerIndex].username !== username) {
            err(ws, 'NOT_YOUR_TURN', '只有庄家可以补亮');
            return;
          }
          try {
            if (g.awaitAutoBury && d.extra && d.cardIds === null) g.finishAutoBury();
            else g.buryReveal(d.cardIds);
          } catch (e) {
            err(ws, 'BAD_REVEAL', e.message);
            return;
          }
          broadcastGameState(room);
          return;
        }
        if (g.phase !== 'reveal') {
          err(ws, 'BAD_PHASE', '当前不是亮牌阶段');
          return;
        }
        const seatIdx = room.seats.findIndex((s) => s && s.username === username);
        if (d.extra || g.revealDone[seatIdx]) {
          err(ws, 'BAD_REVEAL', '本次亮牌已提交');
          return;
        }
        if (d.cardIds != null && !Array.isArray(d.cardIds)) {
          err(ws, 'BAD_REVEAL', '亮牌无效');
          return;
        }
        const ids = d.cardIds ?? null;
        try {
          g.reveal(seatIdx, ids);
        } catch (e) {
          err(ws, 'BAD_REVEAL', e.message);
          return;
        }
        advanceTribute(g);
        broadcastGameState(room);
        return;
      }
      if (msg.type === 'tribute_give') {
        const room = activeRoom,
          g = room?.game;
        if (room?.mode !== 'p6' || g?.phase !== 'tribute' || g.tributeState.step !== 'give') {
          err(ws, 'BAD_PHASE', '当前不是进贡阶段');
          return;
        }
        if (room.seats[g.currentSeat].username !== username) {
          err(ws, 'NOT_YOUR_TURN', '还没有轮到你进贡');
          return;
        }
        try {
          g.tributeGive(d.cardId);
        } catch (e) {
          err(ws, 'BAD_GIVE', e.message);
          return;
        }
        broadcastGameState(room);
        return;
      }
      if (msg.type === 'tribute_take') {
        const roomId = userRoom.get(username);
        const room = roomId && rooms.get(roomId);
        if (!room || !room.game) {
          err(ws, 'NO_GAME', '游戏未开始');
          return;
        }
        const g = room.game;
        const st = g.state();
        if (st.phase !== 'tribute' || !st.tributeState || st.tributeState.step !== 'take') {
          err(ws, 'BAD_PHASE', '当前不是退贡阶段');
          return;
        }
        const seatIdx = room.seats.findIndex((s) => s && s.username === username);
        if (st.currentSeat !== seatIdx) {
          err(ws, 'NOT_YOUR_TURN', '还没轮到你退贡');
          return;
        }
        try {
          g.tributeTake(String(d.cardId || ''));
        } catch (e) {
          err(ws, 'BAD_TAKE', e.message);
          return;
        }
        advanceTribute(g);
        broadcastGameState(room);
        return;
      }
      if (msg.type === 'bury') {
        const roomId = userRoom.get(username);
        const room = roomId && rooms.get(roomId);
        if (!room || !room.game) {
          err(ws, 'NO_GAME', '游戏未开始');
          return;
        }
        const g = room.game;
        const st = g.state();
        if (st.phase !== 'bury') {
          err(ws, 'BAD_PHASE', '当前不是埋底阶段');
          return;
        }
        const seatIdx = room.seats.findIndex((s) => s && s.username === username);
        if (st.currentSeat !== seatIdx) {
          err(ws, 'NOT_YOUR_TURN', '只有庄家可以埋底');
          return;
        }
        const ids = Array.isArray(d.cardIds) ? d.cardIds : [];
        try {
          g.bury(ids);
        } catch (e) {
          err(ws, 'BAD_BURY', e.message);
          return;
        }
        broadcastGameState(room);
        return;
      }
      if (msg.type === 'play') {
        const roomId = userRoom.get(username);
        const room = roomId && rooms.get(roomId);
        if (!room || !room.game) {
          err(ws, 'NO_GAME', '游戏未开始');
          return;
        }
        const g = room.game;
        const st = g.state();
        if (st.phase !== 'trick') {
          err(ws, 'BAD_PHASE', '当前不是打牌阶段');
          return;
        }
        const seatIdx = room.seats.findIndex((s) => s && s.username === username);
        if (st.currentSeat !== seatIdx) {
          err(ws, 'NOT_YOUR_TURN', '还没轮到你出牌');
          return;
        }
        const ids = Array.isArray(d.cardIds) ? d.cardIds : [];
        try {
          g.play(ids);
        } catch (e) {
          err(
            ws,
            'BAD_PLAY',
            {
              THROW_NOT_BIGGEST: '别家有更大的牌，请重新选择',
              THROW_NOT_TOP: '请从本门最大的牌开始甩',
              ILLEGAL_RESPONSE: '请按领出牌型跟牌',
            }[e.message] || e.message,
          );
          return;
        }
        broadcastGameState(room);
        return;
      }
      if (msg.type === 'next_round') {
        const roomId = userRoom.get(username);
        const room = roomId && rooms.get(roomId);
        if (!room || !room.game) {
          err(ws, 'NO_GAME', '游戏未开始');
          return;
        }
        const g = room.game;
        if (g.phase !== 'round_end') {
          err(ws, 'BAD_PHASE', '当前不是结算阶段');
          return;
        }
        g.nextRound();
        broadcastGameState(room);
        return;
      }
      err(ws, 'UNKNOWN_TYPE', '未知消息类型: ' + msg.type);
    });

    ws.on('close', () => {
      const uname = ws._username;
      if (uname) {
        const s = sessions.get(uname);
        if (s && s.ws === ws) {
          s.ws = null;
          const roomId = userRoom.get(uname);
          if (roomId) {
            const room = rooms.get(roomId);
            if (room) {
              broadcastRoom(room);
              if (room.game) broadcastGameState(room);
            }
          }
        }
      }
      broadcastPresence();
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  return {
    server,
    wss,
    port: server.address().port,
    close: () =>
      new Promise((resolve) => {
        clearInterval(heartbeat);
        for (const client of wss.clients) client.terminate();
        wss.close();
        server.close(() => resolve());
      }),
    _testReset: () => {
      rooms.clear();
      userRoom.clear();
    },
    _testSetTribute: (roomId, plan) => {
      const r = rooms.get(roomId);
      if (r && r.game) r.game.tributePlan = plan;
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = await startNetServer({ port: Number(process.env.PORT || 8090) });
  console.log('红心对决联网版已启动: http://127.0.0.1:' + app.port + '（单机版在 8080）');
}
