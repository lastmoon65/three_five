import { readFileSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export function practiceAccounts() {
  return ['小玩家', '栗子', '阿橘', '小葵'].map((nickname, i) => ({
    username: 'practice' + i,
    nickname,
    password: randomUUID(),
  }));
}

// No accounts are bundled with the deployed game. Missing configuration starts a loopback-only practice table.
export function loadConfig() {
  const path =
    process.env.HX_ACCOUNTS || fileURLToPath(new URL('./.local/accounts.json', import.meta.url));
  if (!process.env.HX_ACCOUNTS && !existsSync(path)) {
    const accounts = practiceAccounts();
    return { accounts, practice: true, host: '127.0.0.1' };
  }
  const accounts = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  if (
    !Array.isArray(accounts) ||
    accounts.length < 4 ||
    accounts.some(
      (a) =>
        !a ||
        typeof a.username !== 'string' ||
        !a.username.trim() ||
        a.username !== a.username.trim() ||
        typeof a.password !== 'string' ||
        !a.password.trim() ||
        (a.nickname != null && typeof a.nickname !== 'string'),
    ) ||
    new Set(accounts.map((a) => a.username)).size !== accounts.length
  ) {
    throw new Error('请配置至少四个不重名、密码非空的玩家账号');
  }
  return { accounts, host: process.env.HX_HOST || '127.0.0.1', practice: false };
}
