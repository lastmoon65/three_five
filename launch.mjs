// A temporary loopback table that never reads the private account file.
import { execFile } from 'node:child_process';
import { practiceAccounts } from './config.mjs';
import { startNetServer } from './net-server.mjs';

const accounts = practiceAccounts();
const app = await startNetServer({
  port: Number(process.env.HX_PREVIEW_PORT || 0),
  practice: true,
  accounts,
});
const url = 'http://127.0.0.1:' + app.port + '/';
console.log('红心对决 · 本机练习桌 ' + url);
console.log('关闭本窗口即可停止服务。');
if (process.platform === 'win32' && !process.env.HX_NO_OPEN) {
  execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true }, (error) => {
    if (error) console.log('请在浏览器中打开 ' + url);
  });
}
