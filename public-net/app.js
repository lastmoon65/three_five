import { announce, setVoice, stopVoice } from './voices.js';
import { avatar, el, tableController } from './table.js';

const $ = (id) => document.getElementById(id);
const table = tableController(send);
const store = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, val) {
    try {
      if (val) localStorage.setItem(key, val);
      else localStorage.removeItem(key);
    } catch {}
  },
};
let ws,
  user,
  room,
  demo = false,
  seq = 0,
  dealKey,
  token = store.get('hx_token');
let pending,
  requestTimer,
  reconnect,
  noticeTimer,
  retries = 0;
const gameActions = new Set(['reveal', 'tribute_take', 'bury', 'play', 'next_round']);
let mode;
function setMode(next) {
  mode = next === 'p6' ? 'p6' : 'p4';
  document.body.dataset.mode = mode;
  for (const btn of document.querySelectorAll('button[data-mode]'))
    btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
  $('hallMode').textContent = mode === 'p6' ? '双副牌 · 200 分' : '单副牌 · 100 分';
  $('demoNote').textContent =
    mode === 'p6' ? '与五位电脑牌友组队，每人 17 张。' : '和三位电脑牌友对家组队，每人 12 张。';
  $('joinMsg').textContent = '';
}
setMode(new URLSearchParams(location.search).get('mode'));
for (const btn of document.querySelectorAll('button[data-mode]'))
  btn.onclick = () => setMode(btn.dataset.mode);
function notice(text, persistent = false) {
  clearTimeout(noticeTimer);
  $('connMsg').textContent = text;
  $('connMsg').hidden = !text;
  if (text && !persistent) noticeTimer = setTimeout(() => notice(''), 3000);
}
function screen(name) {
  for (const view of document.querySelectorAll('.screen')) view.hidden = view.id !== name + 'View';
  if (document.body.dataset.view !== name) window.scrollTo(0, 0);
  document.body.dataset.view = name;
  $('dissolve').hidden = name !== 'game' || !mySeat()?.isHost;
}
function busy(type) {
  clearTimeout(requestTimer);
  pending = type;
  $('app').inert = !!type;
  $('app').setAttribute('aria-busy', String(!!type));
  if (type)
    requestTimer = setTimeout(() => {
      notice('连接超时，正在恢复牌桌', true);
      ws?.close();
    }, 9000);
}
function send(type, data = {}) {
  if (pending) return;
  if (ws?.readyState !== WebSocket.OPEN) return notice('正在恢复连接，请稍候');
  if (gameActions.has(type)) data.seq = seq;
  busy(type);
  ws.send(JSON.stringify({ type, data }));
}
function mySeat() {
  return room?.seats.find((s) => s?.userId === user?.username);
}
function resetTable() {
  $('sheet').close();
  $('swapSheet').close();
  $('confirmSheet').close();
  $('tableInfo').textContent = '';
  room = null;
  dealKey = null;
  seq = 0;
  stopVoice();
  table.clear();
  $('joinRoomInput').value = '';
  $('joinPanel').hidden = true;
}
function hall() {
  resetTable();
  screen('hall');
  $('createRoomLabel').textContent = demo ? '再开一桌' : '创建房间';
  $('joinRoomBtn').hidden = demo;
}
function signOut(message = '') {
  clearTimeout(reconnect);
  busy(null);
  const current = ws;
  ws = null;
  current?.close();
  if (store.get('hx_token') === token) store.set('hx_token', null);
  token = null;
  user = null;
  resetTable();
  $('password').value = '';
  $('password').type = 'password';
  $('togglePass').setAttribute('aria-pressed', 'false');
  $('togglePass').setAttribute('aria-label', '显示密码');
  $('loginMsg').textContent = message;
  $('onlineList').replaceChildren();
  $('seats').replaceChildren();
  notice('');
  screen('login');
}
function drawRoom() {
  const me = mySeat();
  const total = room.seats.length;
  $('teamTitle').textContent = total === 6 ? '六人 · 间隔组队' : '四人 · 对家组队';
  $('swapLabel').textContent = total === 6 ? '互换座位' : '互换 3 / 4 号位';
  $('roomNum').textContent = room.roomId;
  $('seats').replaceChildren(
    ...room.seats.map((s, i) => {
      const row = el('div', 'seat-row' + (s === me ? ' me' : ''));
      const details = el('div', 'seat-info');
      details.append(
        el('strong', 'name', s ? s.nickname + (s === me ? '（我）' : '') : '等待入座'),
        el('small', '', `${i + 1} 号位 · ${i % 2 === 0 ? '青队' : '橙队'}${s?.isHost ? ' · 房主' : ''}`),
      );
      row.append(s ? avatar(i) : el('span', 'vacant', '+'), details);
      const state = s ? (!s.connected ? '离线' : s.ready ? '已准备' : '未准备') : '空位';
      row.append(el('span', 'seat-state' + (s?.connected && s.ready ? ' ready' : ''), state));
      return row;
    }),
  );
  const n = room.seats.filter((s) => s?.ready && s.connected).length;
  $('readyBtn').textContent = me.ready ? '取消准备' : '准备';
  $('readyBtn').classList.toggle('primary', !me.ready);
  $('startGameBtn').hidden = !me.isHost;
  $('startGameBtn').disabled = n !== total;
  $('swapBtn').disabled =
    total === 6 ? !room.seats.slice(1).some(Boolean) : !room.seats[2] && !room.seats[3];
  $('roomTip').textContent =
    n === total
      ? me.isHost
        ? '全员就绪，可以开始了'
        : '等待房主开始'
      : '已准备 ' + n + ' / ' + total + (total === 6 ? ' · 同色队友，间隔就座' : ' · 对家是你的队友');
  $('leaveRoomBtn').textContent = me.isHost ? '解散房间' : '离开房间';
  screen('room');
}
function handle({ type, data: d = {} }) {
  if (type === 'error') {
    const action = pending;
    busy(null);
    if (d.code === 'AUTH_FAIL') return signOut(d.message);
    if (action === 'join_room') $('joinMsg').textContent = d.message;
    else
      notice(
        /^[A-Z_]+$/.test(d.message) ? '这次操作未生效，请重新选择' : d.message || '操作失败，请重试',
      );
    return;
  }
  if (type === 'kicked') return signOut('账号已在其他设备登录');
  if (type === 'logged_out') return signOut();
  if (type === 'auth_ok') {
    token = d.token;
    store.set('hx_token', token);
    user = d.user;
    retries = 0;
    seq = 0;
    notice('');
    $('password').value = '';
    $('me').textContent = user.nickname;
    $('loginMsg').textContent = '';
    if (!d.roomId) {
      const open = demo && pending === 'login';
      busy(null);
      hall();
      if (open) send('create_room', { mode });
    }
  } else if (type === 'presence') {
    $('onlineCount').textContent = d.online.length + ' 人';
    $('onlineList').replaceChildren(
      ...d.online.map((name, i) => {
        const li = el('li');
        li.append(
          avatar(i),
          el('span', 'name', name === user?.username ? user.nickname + '（我）' : name),
        );
        return li;
      }),
    );
  } else if (type === 'room_updated') {
    room = d;
    if (room.phase !== 'waiting') $('swapSheet').close();
    setMode(d.mode);
    if (!mySeat()) {
      busy(null);
      hall();
      return;
    }
    if (d.phase === 'waiting') {
      if (!['start_game', 'leave_room'].includes(pending)) busy(null);
      drawRoom();
    }
  } else if (type === 'game_state') {
    if (d.roomId !== room?.roomId || d.seq <= seq || d.seats[d.me]?.userId !== user?.username) return;
    seq = d.seq;
    const resume = ['login', 'resume'].includes(pending);
    // 同一手牌里，其他人的亮牌广播不能提前解除防重。重发后旧请求已结束。
    const nextDeal = [d.roomId, d.roundNo, d.redealCount].join('.');
    const waitingForReveal =
      pending === 'reveal' && dealKey === nextDeal && d.phase === 'reveal' && !d.revealDone[d.me];
    dealKey = nextDeal;
    if (!waitingForReveal) busy(null);
    screen('game');
    table.render(d, resume);
    if (!resume && !d.paused && d.playCall) announce(d.playCall);
  } else if (type === 'room_left' || type === 'room_dissolved') {
    busy(null);
    hall();
    notice(type === 'room_left' ? '已离开房间' : '房间已解散');
  }
}
function connect(credentials) {
  clearTimeout(reconnect);
  busy(credentials.token ? 'resume' : 'login');
  if (credentials.token) notice('正在恢复连接…', true);
  const previous = ws;
  const socket = new WebSocket(
    (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws',
  );
  ws = socket;
  previous?.close();
  socket.onopen = () => {
    if (ws === socket) socket.send(JSON.stringify({ type: 'auth', data: credentials }));
  };
  socket.onmessage = (e) => {
    if (ws !== socket) return;
    try {
      handle(JSON.parse(e.data));
    } catch (error) {
      console.error('无法显示牌局', error);
      busy(null);
      notice('牌局同步失败，请刷新后重试', true);
    }
  };
  socket.onclose = () => {
    if (ws !== socket) return;
    if (!token) return signOut('连接失败，请检查网络后重试');
    busy('resume');
    notice('连接中断，正在重连…', true);
    reconnect = setTimeout(() => connect({ token }), Math.min(6000, 700 * 2 ** retries++));
  };
}
$('loginForm').onsubmit = (e) => {
  e.preventDefault();
  if (pending) return;
  if (demo) return connect({ practice: true });
  const username = $('username').value.trim(),
    password = $('password').value;
  if (!username || !password) {
    $('loginMsg').textContent = '请输入账号和密码';
    return;
  }
  connect({ username, password });
};
$('togglePass').onclick = () => {
  const show = $('password').type === 'password';
  $('password').type = show ? 'text' : 'password';
  $('togglePass').setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
  $('togglePass').setAttribute('aria-pressed', String(show));
};
$('logoutBtn').onclick = () => send('logout');
$('createRoomBtn').onclick = () => send('create_room', { mode });
$('joinRoomBtn').onclick = () => {
  $('joinPanel').hidden = false;
  $('joinMsg').textContent = '';
  $('joinRoomInput').focus();
};
$('joinCancelBtn').onclick = () => {
  $('joinPanel').hidden = true;
};
$('joinPanel').onsubmit = (e) => {
  e.preventDefault();
  const roomId = $('joinRoomInput').value.trim();
  if (!/^\d{6}$/.test(roomId)) {
    $('joinMsg').textContent = '请输入 6 位房间号';
    return;
  }
  $('joinMsg').textContent = '';
  send('join_room', { roomId, mode });
};
$('readyBtn').onclick = () => send('ready', { ready: !mySeat().ready });
$('startGameBtn').onclick = () => send('start_game');
$('swapBtn').onclick = () => {
  if (room?.phase !== 'waiting') return;
  if (room.mode !== 'p6') return send('swap_seats', { a: 2, b: 3 });
  for (const id of ['swapA', 'swapB']) {
    $(id).replaceChildren(
      ...room.seats
        .slice(1)
        .map((s, i) => new Option(i + 2 + ' · ' + (s?.nickname || '空位'), String(i + 1))),
    );
  }
  $('swapB').value = '2';
  updateSwap();
  $('swapSheet').showModal();
};
function updateSwap() {
  const a = $('swapA').value,
    b = $('swapB').value;
  $('confirmSwap').disabled = a === b || (!room.seats[a] && !room.seats[b]);
}
$('swapA').onchange = $('swapB').onchange = updateSwap;
$('cancelSwap').onclick = () => $('swapSheet').close();
$('confirmSwap').onclick = () => {
  $('swapSheet').close();
  if (room?.phase !== 'waiting') return;
  send('swap_seats', { a: Number($('swapA').value), b: Number($('swapB').value) });
};
$('copyRoomBtn').onclick = async () => {
  try {
    await navigator.clipboard.writeText(room.roomId);
    notice('房号已复制');
  } catch {
    notice('请长按复制房号 ' + room.roomId);
  }
};
function leave() {
  $('sheet').close();
  if (mySeat()?.isHost) $('confirmSheet').showModal();
  else send('leave_room');
}
$('leaveRoomBtn').onclick = $('dissolve').onclick = leave;
$('confirmLeave').onclick = () => {
  $('confirmSheet').close();
  send('leave_room');
};
$('cancelLeave').onclick = () => $('confirmSheet').close();
$('theme').value = document.documentElement.dataset.theme || 'system';
$('theme').onchange = (e) => {
  document.documentElement.dataset.theme = e.target.value;
  store.set('hx_theme', e.target.value);
};
const preferredLayout = new URLSearchParams(location.search).get('layout') || store.get('hx_layout');
$('layout').value = preferredLayout === 'grid' ? 'grid' : 'stack';
function applyLayout() {
  document.documentElement.dataset.layout = $('layout').value;
  table.arrange();
}
applyLayout();
$('layout').onchange = () => {
  store.set('hx_layout', $('layout').value);
  const url = new URL(location.href);
  if (url.searchParams.has('layout')) {
    url.searchParams.delete('layout');
    history.replaceState(null, '', url);
  }
  applyLayout();
};
$('voice').value = store.get('hx_voice') === 'off' ? 'off' : 'on';
setVoice($('voice').value === 'on');
$('voice').onchange = () => {
  store.set('hx_voice', $('voice').value);
  setVoice($('voice').value === 'on');
};
$('motion').value = store.get('hx_motion') || 'auto';
function applyMotion() {
  document.documentElement.dataset.motion = $('motion').value;
  if ($('motion').value === 'off') table.stop();
}
applyMotion();
$('motion').onchange = () => {
  applyMotion();
  store.set('hx_motion', $('motion').value);
};
$('clearRule').textContent =
  '四清领出，其他人各跟 4 张。先出分牌（10、K 优先于 5），再主牌，再副牌。手里没有分牌，才可用整组真杠或假杠替代。';
$('settings').onclick = () => {
  $('tableInfo').textContent = room ? '房间 ' + room.roomId + ' · ' + user.nickname : '';
  $('ruleDetail').open = false;
  $('sheet').showModal();
};
$('rules').onclick = () => {
  $('settings').click();
  $('ruleDetail').open = true;
};
$('closeSheet').onclick = () => $('sheet').close();
screen('login');
$('loginBtn').disabled = true;
try {
  demo = (await (await fetch('./mode.json', { cache: 'no-store' })).json()).practice === true;
} catch {
  /* 原四人联网服务没有模式标识 */
}
$('credentials').hidden = demo;
$('demoNote').hidden = $('demoModes').hidden = !demo;
$('loginTitle').textContent = demo ? '本机练习桌' : '登录牌桌';
$('loginBtn').textContent = demo ? '一人试玩' : '登录';
$('loginBtn').disabled = false;
if (token) connect({ token });
