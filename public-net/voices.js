import { voiceMap } from './voice-map.js';

// 同一席位在所有手机上使用同一套本地语音。收到确认事件才播放，不按点牌动作猜测。
let ctx, audio, loading, active;
let enabled = true;
let serial = 0;
let retryAt = 0;

function cancel() {
  serial++;
  if (active) {
    active.stop();
    active.disconnect();
    active = null;
  }
}

function unlock() {
  if (!enabled) return;
  try {
    if (!ctx) ctx = new AudioContext({ sampleRate: 22050 });
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    if (!loading && Date.now() >= retryAt) {
      loading = fetch('./calls.mp3').then((r) => {
        if (!r.ok) throw Error('加载报牌语音失败');
        return r.arrayBuffer();
      }).then((data) => ctx.decodeAudioData(data))
        .then((buffer) => { audio = buffer; })
        .catch(() => { loading = null; retryAt = Date.now() + 30000; });
    }
  } catch {
    // 浏览器禁用声音时仍可正常打牌。
  }
}

export function setVoice(on) {
  enabled = on;
  if (!on) cancel();
}

export function announce(cue) {
  if (!enabled || !cue || document.hidden) return;
  const segment = voiceMap[cue.seat]?.[cue.key];
  if (!segment || !ctx || ctx.state !== 'running') return;
  cancel();
  const ticket = serial;
  const now = performance.now();
  const play = () => {
    if (!audio || ticket !== serial || document.hidden || performance.now() - now > 650) return;
    const source = ctx.createBufferSource();
    source.buffer = audio;
    source.connect(ctx.destination);
    source.onended = () => {
      source.disconnect();
      if (active === source) active = null;
    };
    active = source;
    source.start(0, ...segment);
  };
  if (audio) play();
  else loading?.then(play);
}

export function stopVoice() { cancel(); }
document.addEventListener('click', unlock, true);
document.addEventListener('touchend', unlock, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); });
