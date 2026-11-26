import { copyFile, mkdir } from 'node:fs/promises';
await mkdir('web/vendor', { recursive: true });
for (const [from, to] of [
  ['@xterm/xterm/lib/xterm.js', 'xterm.js'],
  ['@xterm/xterm/css/xterm.css', 'xterm.css'],
  ['@xterm/addon-fit/lib/addon-fit.js', 'addon-fit.js'],
  ['dompurify/dist/purify.min.js', 'purify.js'],
  ['marked/lib/marked.umd.js', 'marked.js'],
]) await copyFile(`node_modules/${from}`, `web/vendor/${to}`);
