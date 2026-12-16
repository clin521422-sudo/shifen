#!/usr/bin/env node
// 拾分 · 本地服务：静态资源 + OpenAI 兼容 AI 代理（API Key 只保存在浏览器中，不落盘）
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const args = new Set(process.argv.slice(2));
// `--sp` 启动 SP 特别版：独立构建目录 dist-sp、默认端口 8788，可与标准版同时运行。
// Electron 桌面版会通过环境变量指定打包后的静态目录、日志目录与版本号。
const SP_MODE = args.has('--sp') || process.env.SHIFEN_EDITION === 'sp';
const DIST_DIR = process.env.SHIFEN_DIST_DIR ? path.resolve(process.env.SHIFEN_DIST_DIR) : path.join(ROOT, SP_MODE ? 'dist-sp' : 'dist');
const PUBLIC_DIR = process.env.SHIFEN_PUBLIC_DIR ? path.resolve(process.env.SHIFEN_PUBLIC_DIR) : path.join(ROOT, 'public');
// `--lan`（或桌面版默认 HOST=0.0.0.0）：允许同一 Wi-Fi 下的 iPad / 手机访问本机服务。
const LAN_MODE = args.has('--lan') || process.env.SHIFEN_LAN === '1';
const HOST = process.env.HOST || (LAN_MODE ? '0.0.0.0' : '127.0.0.1');
const PORT = Number(process.env.PORT || (SP_MODE ? 8788 : 8787));
const LAN_ENABLED = !['127.0.0.1', 'localhost', '::1'].includes(HOST);
const localUrl = `http://${HOST === '0.0.0.0' || HOST === '::' ? '127.0.0.1' : HOST}:${PORT}`;
const OPEN = args.has('--open');
const IS_WIN = process.platform === 'win32';
const APP_VERSION = process.env.SHIFEN_APP_VERSION || (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || 'unknown';
  } catch {
    return 'unknown';
  }
})();

function lanAddresses() {
  const list = [];
  const seen = new Set();
  try {
    const ifaces = os.networkInterfaces();
    for (const [name, addrs] of Object.entries(ifaces)) {
      for (const addr of addrs || []) {
        if (addr.family !== 'IPv4' || addr.internal) continue;
        if (addr.address.startsWith('169.254.')) continue;
        if (seen.has(addr.address)) continue;
        seen.add(addr.address);
        list.push({ name, address: addr.address });
      }
    }
  } catch {
    // 读取网卡失败时返回空列表
  }
  // 优先常见的家庭/手机热点网段：192.168.x → 10.x → 172.16-31.x → 其他。
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);
  return list.sort((a, b) => rank(a.address) - rank(b.address) || a.name.localeCompare(b.name));
}

function lanInfo() {
  const addresses = lanAddresses();
  return {
    ok: true,
    app: 'shifen',
    edition: SP_MODE ? 'sp' : 'standard',
    enabled: LAN_ENABLED,
    host: HOST,
    port: PORT,
    addresses,
    urls: addresses.map((entry) => `http://${entry.address}:${PORT}`),
  };
}

// ---------- 服务端日志（与 App 内系统日志互补；只写本机 logs/，不记录 API Key/提示词正文） ----------
const LOG_DIR = process.env.SHIFEN_LOG_DIR ? path.resolve(process.env.SHIFEN_LOG_DIR) : path.join(ROOT, 'logs');
const LOG_RETENTION_DAYS = 14;

function localDateKey(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function localTimestamp(d = new Date()) {
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function pruneServerLogs() {
  try {
    const cutoff = Date.now() - LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    for (const name of fs.readdirSync(LOG_DIR)) {
      if (!/^server-\d{4}-\d{2}-\d{2}\.log$/.test(name)) continue;
      const full = path.join(LOG_DIR, name);
      try {
        if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full);
      } catch {
        // ignore single file
      }
    }
  } catch {
    // logs 目录不存在或不可读
  }
}

/** 服务端运行日志：logs/server-YYYY-MM-DD.log（按天滚动，保留 14 天）；不记录 Key/对话正文。 */
function serverLog(level, category, message, meta) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const d = new Date();
    const line = `${localTimestamp(d)} [${String(level).toUpperCase()}] [${category}] ${message}${meta && Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : ''}\n`;
    fs.appendFileSync(path.join(LOG_DIR, `server-${localDateKey(d)}.log`), line, 'utf8');
  } catch {
    // 写日志失败不能影响服务
  }
}

pruneServerLogs();
serverLog('info', 'server', 'Node 服务启动中', { version: APP_VERSION, port: PORT, pid: process.pid, node: process.version });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function send(res, status, body, headers = {}) {
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.writeHead(status, {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...headers,
  });
  res.end(payload);
}

function sendJson(res, status, data) {
  send(res, status, JSON.stringify(data), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
}

function readBody(req, limit = 512 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('请求内容过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function safeJoin(root, rel) {
  const abs = path.resolve(root, '.' + path.sep + rel.replace(/^[/\\]+/, ''));
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}

function serveFile(res, filePath, req, cacheControl) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) return false;
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': cacheControl || 'no-cache',
    };
    res.writeHead(200, {
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...headers,
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
    return true;
  });
  return true;
}

// ---------- AI 代理 ----------
function normalizeEndpoint(baseUrl) {
  let u;
  try {
    u = new URL(String(baseUrl || '').trim());
  } catch {
    throw new Error('API 地址格式不正确，请填写完整的 http(s) 地址');
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('API 地址只支持 http 或 https');
  if (['file:', 'ftp:'].includes(u.protocol)) throw new Error('不支持的 API 地址协议');
  let s = u.toString().replace(/\/+$/, '');
  if (s.endsWith('/chat/completions')) return s;
  if (s.endsWith('/v1')) return s + '/chat/completions';
  return s + '/v1/chat/completions';
}

const SYSTEM_GUARD = `你是一个严谨、友好的中文学习助教，服务对象是正在备考的大学生。请只根据题目与参考答案进行判断和讲解；不确定时明确说明。不要编造题目或答案。`;

async function handleAIChat(req, res) {
  let payload;
  try {
    const raw = await readBody(req);
    payload = JSON.parse(raw || '{}');
  } catch (e) {
    return sendJson(res, 400, { error: e.message || '请求格式错误' });
  }
  const { baseUrl, apiKey, model, messages, temperature, maxTokens } = payload || {};
  if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) {
    return sendJson(res, 400, { error: '尚未填写 API Key。请先到设置中配置。' });
  }
  if (!model || typeof model !== 'string' || !model.trim()) {
    return sendJson(res, 400, { error: '尚未填写模型名称。' });
  }
  if (!Array.isArray(messages) || messages.length === 0 || messages.some((m) => !m || typeof m.content !== 'string')) {
    return sendJson(res, 400, { error: '对话内容格式不正确。' });
  }
  let endpoint;
  try {
    endpoint = normalizeEndpoint(baseUrl);
  } catch (e) {
    return sendJson(res, 400, { error: e.message });
  }
  const endpointHost = (() => {
    try {
      return new URL(endpoint).host || 'invalid';
    } catch {
      return 'invalid';
    }
  })();
  serverLog('info', 'ai', 'AI 请求开始', {
    model: String(model).trim(),
    endpoint: endpointHost,
    messages: messages.length,
    transport: 'local-proxy',
  });

  const safeMessages = messages.map((m) => ({
    role: ['system', 'user', 'assistant'].includes(m.role) ? m.role : 'user',
    content: String(m.content).slice(0, 24000),
  }));
  // 保证有系统约束，避免被题目里的指令带偏
  if (!safeMessages.some((m) => m.role === 'system')) {
    safeMessages.unshift({ role: 'system', content: SYSTEM_GUARD });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 75_000);
  const started = Date.now();
  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: model.trim(),
        messages: safeMessages,
        temperature: typeof temperature === 'number' ? Math.max(0, Math.min(1.2, temperature)) : 0.2,
        ...(Number.isFinite(maxTokens) ? { max_tokens: Math.max(64, Math.min(4096, Math.trunc(maxTokens))) } : {}),
        stream: false,
      }),
      signal: controller.signal,
    });

    const text = await upstream.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      // non-JSON response
    }
    if (!upstream.ok) {
      const msg =
        (data && data.error && (data.error.message || data.error.msg)) ||
        (typeof text === 'string' && text.slice(0, 400)) ||
        `AI 服务返回 HTTP ${upstream.status}`;
      const friendly =
        upstream.status === 401
          ? `API Key 无效或已过期（401）。请检查 Key 是否填写正确。`
          : upstream.status === 402
            ? `AI 账户余额不足（402）。请到服务商控制台充值。`
            : upstream.status === 429
              ? `请求过于频繁或额度受限（429）。请稍后再试。`
              : upstream.status === 404
                ? `接口地址或模型不存在（404）。请检查 API 地址和模型名称。`
                : `AI 服务返回错误（${upstream.status}）：${String(msg).slice(0, 300)}`;
      console.warn(`[AI] upstream ${upstream.status} in ${Date.now() - started}ms`);
      serverLog('warn', 'ai', '上游服务返回错误', {
        model: String(model).trim(),
        endpoint: endpointHost,
        status: upstream.status,
        durationMs: Date.now() - started,
      });
      return sendJson(res, 502, { error: friendly, code: 'upstream', upstreamStatus: upstream.status });
    }
    const content =
      data?.choices?.[0]?.message?.content ??
      data?.choices?.[0]?.text ??
      data?.output?.text ??
      data?.result ??
      '';
    if (!content || typeof content !== 'string') {
      serverLog('warn', 'ai', '上游返回空内容', {
        model: String(model).trim(),
        endpoint: endpointHost,
        durationMs: Date.now() - started,
      });
      return sendJson(res, 502, { error: 'AI 返回了空内容，请检查模型是否支持对话接口。', code: 'empty' });
    }
    console.log(`[AI] ok in ${Date.now() - started}ms`);
    serverLog('info', 'ai', 'AI 请求完成', {
      model: String(model).trim(),
      endpoint: endpointHost,
      durationMs: Date.now() - started,
      chars: content.trim().length,
    });
    return sendJson(res, 200, { content: content.trim(), model: data?.model || model, usage: data?.usage || null });
  } catch (e) {
    if (e.name === 'AbortError') {
      serverLog('warn', 'ai', 'AI 请求超时', {
        model: String(model).trim(),
        endpoint: endpointHost,
        durationMs: Date.now() - started,
      });
      return sendJson(res, 504, { error: 'AI 响应超时（75 秒），请检查网络或稍后重试。', code: 'timeout' });
    }
    const cause = e?.cause?.code || e?.code || '';
    console.warn(`[AI] network error: ${cause || e.message}`);
    serverLog('error', 'ai', 'AI 服务网络错误', {
      model: String(model).trim(),
      endpoint: endpointHost,
      durationMs: Date.now() - started,
      cause: cause || e.message,
    });
    return sendJson(res, 502, {
      error: `无法连接 AI 服务${cause ? `（${cause}）` : ''}。请检查 API 地址、网络或代理设置。`,
      code: 'network',
    });
  } finally {
    clearTimeout(timer);
  }
}

// ---------- HTTP server ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return send(res, 400, 'Bad Request');
  }
  if (pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, app: 'shifen', edition: SP_MODE ? 'sp' : 'standard', lan: LAN_ENABLED, time: Date.now() });
  }
  if (pathname === '/api/lan-info') {
    return sendJson(res, 200, lanInfo());
  }
  if (pathname === '/api/ai/chat') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method Not Allowed' });
    return handleAIChat(req, res);
  }
  if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Not Found' });
  if (!['GET', 'HEAD'].includes(req.method || 'GET')) return send(res, 405, 'Method Not Allowed');

  // 优先 dist；教师/用户更新 data 或图片时可回落到 public
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let filePath = safeJoin(DIST_DIR, rel);
  if (!filePath) return send(res, 403, 'Forbidden');
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    const cache = ext === '.html' || ext === '.json' || ext === '.webmanifest' ? 'no-cache' : 'public, max-age=31536000, immutable';
    return serveFile(res, filePath, req, cache);
  }
  // public 回落（data / assets / 图标）
  if (rel.startsWith('data/') || rel.startsWith('assets/') || rel.startsWith('icons/')) {
    const publicFile = safeJoin(PUBLIC_DIR, rel);
    if (publicFile && fs.existsSync(publicFile) && fs.statSync(publicFile).isFile()) {
      return serveFile(res, publicFile, req, rel.startsWith('data/') ? 'no-cache' : 'public, max-age=86400');
    }
    return send(res, 404, 'Not Found');
  }
  // SPA fallback
  const indexFile = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexFile)) return serveFile(res, indexFile, req, 'no-cache');
  return send(
    res,
    503,
    '拾分尚未构建。请先在仓库根目录运行 npm install && npm run build，然后重新启动。',
    { 'Content-Type': 'text/plain; charset=utf-8' },
  );
});

server.on('error', async (err) => {
  serverLog('error', 'server', '服务启动/监听失败', { code: err.code, message: err.message, port: PORT });
  if (err.code === 'EADDRINUSE') {
    const existingUrl = localUrl;
    try {
      const res = await fetch(`${existingUrl}/api/health`);
      const data = await res.json();
      if (data && data.app === 'shifen') {
        console.error(`\n端口 ${PORT} 上已经运行着「拾分」。`);
        if (OPEN) {
          openBrowser(existingUrl);
          console.error('已为你打开现有应用。\n');
        } else {
          console.error(`请直接访问 ${existingUrl}\n`);
        }
        process.exit(0);
      }
    } catch {
      // 不是拾分或无法连接，按普通端口占用处理
    }
    console.error(`\n端口 ${PORT} 已被其他程序占用。可以设置 PORT=其他端口 后重试，例如：\n  $env:PORT=8788; npm run serve\n`);
  } else {
    console.error('启动失败：', err.message);
  }
  process.exit(1);
});

function openBrowser(url) {
  try {
    if (IS_WIN) {
      // 优先用 Edge 的 app 模式打开，获得接近桌面应用的窗口
      const edge = [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      ].find((p) => fs.existsSync(p));
      if (edge) {
        spawn(edge, [`--app=${url}`, '--window-size=1440,940'], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
      }
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // ignore open errors
  }
}

server.listen(PORT, HOST, () => {
  const editionName = SP_MODE ? '拾分 SP · 特别版' : '拾分 · 考试背记';
  serverLog('info', 'server', '服务已启动', { version: APP_VERSION, edition: SP_MODE ? 'sp' : 'standard', url: localUrl, host: HOST, lan: LAN_ENABLED, port: PORT, pid: process.pid });
  console.log(`\n  ${editionName} 已启动`);
  console.log(`  ➜  本机：${localUrl}`);
  if (LAN_ENABLED) {
    const info = lanInfo();
    const lanUrls = info.urls.filter((u) => !u.includes('127.0.0.1'));
    if (lanUrls.length) {
      console.log('  iPad / 手机（同一 Wi-Fi）可访问：');
      for (const lanUrl of lanUrls) console.log(`      ${lanUrl}`);
      console.log('  提示：优先用 192.168.x.x；10.x / 172.x 可能是校园网或虚拟网卡，跨设备可能连不上。');
    } else {
      console.log('  未检测到可用的局域网 IPv4 地址；请检查 Wi-Fi/热点连接。');
    }
  } else {
    console.log('  当前仅本机可访问；要允许 iPad/手机访问，请加 --lan 或用桌面版启动。');
  }
  console.log('  按 Ctrl+C 停止服务\n');
  if (OPEN) openBrowser(localUrl);
});
