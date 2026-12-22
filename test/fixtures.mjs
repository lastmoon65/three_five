import { startNetServer } from '../net-server.mjs';

export const accounts = ['青团', '小麦', '桃子', '阿橘', '海盐','小满','星辰'].map((nickname, i) => ({
  username: 'player' + (i + 1),
  nickname,
  password: 'local-test-only',
}));

// Fixed deals exercise manual bury. Separate engine simulations cover random deals and auto-bury.
export function startTestServer(options = {}) {
  return startNetServer({ accounts, port: 0, rng: () => 0.24, ...options });
}
