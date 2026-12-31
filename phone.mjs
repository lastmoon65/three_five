// Optional local Wi-Fi bridge for two temporary practice tables.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { BlockList } from 'node:net';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { deflateSync, crc32 } from 'node:zlib';
import { execFile } from 'node:child_process';
import { practiceAccounts } from './config.mjs';
import { startNetServer } from './net-server.mjs';

const local = fileURLToPath(new URL('./.local/phone/', import.meta.url));
const require = createRequire(import.meta.url);
const qrLib = join(
  dirname(process.execPath),
  'node_modules/npm/node_modules/qrcode-terminal/vendor/QRCode',
);
const QR = require(qrLib);
const { Q } = require(join(qrLib, 'QRErrorCorrectLevel'));
function uint32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(type, payload) {
  const raw = Buffer.concat([Buffer.from(type), payload]);
  return Buffer.concat([uint32(payload.length), raw, uint32(crc32(raw))]);
}
// Lossless, unscaled square modules with a five-module white quiet zone.
function encode(text) {
  const qr = new QR(-1, Q);
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(),
    quiet = 5,
    scale = 10,
    size = (n + 2 * quiet) * scale;
  const pixels = Buffer.alloc((size + 1) * size, 255);
  for (let y = 0; y < size; y++) {
    const row = y * (size + 1);
    pixels[row] = 0;
    const j = Math.floor(y / scale) - quiet;
    if (j < 0 || j >= n) continue;
    for (let i = 0; i < n; i++)
      if (qr.isDark(j, i)) {
        const x = row + 1 + (i + quiet) * scale;
        pixels.fill(0, x, x + scale);
      }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', Buffer.concat([uint32(size), uint32(size), Buffer.from([8, 0, 0, 0, 0])])),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const wireless = Object.entries(networkInterfaces())
  .filter(([name]) => /^(WLAN|Wi-Fi|无线局域网|无线网络连接)(\s*\d+)?$/i.test(name))
  .flatMap(([, addrs]) => addrs)
  .find(
    (n) =>
      n.family === 'IPv4' &&
      !n.internal &&
      n.cidr &&
      /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address),
  );
if (!wireless) throw Error('没有找到连接到局域网的 WLAN 地址，请先连接 Wi-Fi。');
const { address, netmask } = wireless;
const network = address
  .split('.')
  .map((octet, i) => Number(octet) & Number(netmask.split('.')[i]))
  .join('.');
const localClients = new BlockList();
localClients.addSubnet(network, Number(wireless.cidr.split('/')[1]), 'ipv4');
const validFiles = new Set([
  '/',
  '/mode.json',
  '/app.js',
  '/hand.js',
  '/table.js',
  '/motion.js',
  '/voices.js',
  '/voice-map.js',
  '/calls.mp3',
  '/style.css',
  '/game.css',
  '/stack.css',
  '/dealer.svg',
  '/heart.svg',
]);
const token = () => randomBytes(16).toString('base64url');
const run = token();
const marker = join(local, 'active');
let touched = Date.now();
let connected = 0;
const tables = [];
async function start(mode) {
  const game = await startNetServer({ accounts: practiceAccounts(), port: 0, practice: true });
  const entry = '/' + token(),
    cookie = 'hx_lan_' + mode + '=' + token();
  let host;
  function permitted(req) {
    return req.headers.host === host && localClients.check(req.socket.remoteAddress, 'ipv4');
  }
  function admitted(req) {
    return (req.headers.cookie || '').split(/;\s*/).includes(cookie);
  }
  const gate = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const reject = () => {
      res.writeHead(404);
      res.end('Please scan the QR code on your computer.');
    };
    if (!permitted(req) || req.method !== 'GET') return reject();
    const path = req.url.split('?')[0];
    if (path === entry) {
      touched = Date.now();
      res.writeHead(302, {
        'Set-Cookie': cookie + '; Path=/; HttpOnly; SameSite=Lax',
        Location: '/?mode=' + mode + '&layout=stack',
      });
      res.end();
      return;
    }
    if (!admitted(req) || !validFiles.has(path)) return reject();
    touched = Date.now();
    game.server.emit('request', req, res);
  });
  gate.on('upgrade', (req, socket, head) => {
    if (
      !permitted(req) ||
      !admitted(req) ||
      req.url !== '/ws' ||
      req.headers.origin !== 'http://' + host
    ) {
      socket.destroy();
      return;
    }
    touched = Date.now();
    connected++;
    socket.once('close', () => {
      connected--;
      touched = Date.now();
    });
    game.server.emit('upgrade', req, socket, head);
  });
  await new Promise((ok, fail) => {
    gate.once('error', fail);
    gate.listen(0, address, ok);
  });
  host = address + ':' + gate.address().port;
  tables.push({ game, gate });
  return 'http://' + host + entry;
}
await mkdir(local, { recursive: true });
const codes = [];
for (const [mode, name, bots] of [
  ['p4', '四人桌', 3],
  ['p6', '六人桌', 5],
]) {
  const link = await start(mode);
  const png = encode(link);
  await writeFile(join(local, mode + '.png'), png);
  codes.push(
    `<a href="${link}"><strong>${name}</strong><img alt="${name}二维码" src="data:image/png;base64,${png.toString('base64')}"><span>你 ＋ ${bots} 位电脑牌友</span></a>`,
  );
}
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>红心对决 · 手机试玩</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#083f35;color:#fff7dc;font:16px/1.5 "Microsoft YaHei",system-ui;text-align:center}
main{width:min(100%,720px);margin:auto;padding:26px 30px 22px;background:radial-gradient(ellipse at 50% 0%,#14644d,#083f35 88%)}
h1{font-size:28px;margin:0 0 4px}i{color:#ffcb6a;font-style:normal}
p{margin:0;color:#d9f0e3;font-size:16px}section{display:flex;justify-content:center;gap:24px;margin:22px 0}
a{display:flex;flex:1;min-width:0;flex-direction:column;align-items:center;background:white;border-radius:19px;padding:12px 10px 15px;color:#133f36;text-decoration:none}
img{width:100%;max-width:282px;image-rendering:pixelated;aspect-ratio:1}strong{font-size:23px}span{color:#416659;font-size:15px}
@media(max-width:540px){section{flex-direction:column}a{width:100%}}
</style><main><h1><i>♥</i> 红心对决 · 叠牌试玩</h1>
<p>手机和电脑连同一个 Wi-Fi，用相机扫码</p>
<section>${codes.join('')}</section>
<p>一人试玩　→　准备　→　开始游戏</p></main></html>`;
const page = join(local, '扫码试玩.html');
await writeFile(page, html);
await writeFile(marker, run);
console.log('练习桌已就绪', address);
console.log('保持电脑联网，连续四小时无连接将停止。');
if (!process.env.HX_NO_OPEN)
  execFile('rundll32.exe', ['url.dll,FileProtocolHandler', page], { windowsHide: true });
async function shutdown() {
  for (const { gate, game } of tables) {
    gate.close();
    gate.closeAllConnections();
    await game.close();
  }
  process.exit(0);
}
setInterval(async () => {
  const alive = await readFile(marker, 'utf8').catch(() => '');
  if (alive !== run || (!connected && Date.now() - touched > 4 * 3600000)) await shutdown();
}, 2500);
process.once('SIGINT', shutdown);
