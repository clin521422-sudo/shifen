import type { LanRequestEvent, LanResponsePayload } from './lanHttpServer';
import { PkRoom } from './pkEngine';

/**
 * 把宿主 Android 本地 HTTP 服务（LanHttpServer 插件）收到的请求映射到 PkRoom。
 * 纯函数式处理，不依赖 Capacitor / DOM，便于单测；插件事件监听在 PkPage 里接线。
 *
 * 协议（均为 JSON）：
 *   POST /pk/join    { name }                 -> { ok, playerId, token, name, snapshot }
 *   GET  /pk/state?token=...                  -> { ok, snapshot }
 *   POST /pk/answer  { token, qid, choice }   -> { ok, correct, correctAnswer, explanation, answered, total, finished, snapshot }
 *   GET  /pk/health                           -> { ok, app, phase, players }
 *   OPTIONS *                                 -> 204 (CORS)
 */

const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'Content-Type, Accept',
  'access-control-max-age': '600',
  'cache-control': 'no-store',
};

function json(status: number, data: unknown, extra?: Record<string, string>): LanResponsePayload {
  return {
    status,
    headers: {
      ...CORS_HEADERS,
      'content-type': 'application/json; charset=utf-8',
      ...(extra || {}),
    },
    bodyText: JSON.stringify(data),
  };
}

function parseBody(event: LanRequestEvent): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  let text = event.bodyText;
  if (text === undefined && event.bodyBase64) {
    try {
      // 允许客户端未正确设置 Content-Type 时仍能解析 JSON 请求体
      const binary = atob(event.bodyBase64);
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      text = new TextDecoder().decode(bytes);
    } catch {
      return { ok: false, error: '请求体无法解码。' };
    }
  }
  if (!text) return { ok: true, value: {} };
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, error: '请求体必须是 JSON 对象。' };
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: '请求体不是有效 JSON。' };
  }
}

export function createPkRequestHandler(room: PkRoom): (event: LanRequestEvent) => Promise<LanResponsePayload> {
  return async (event: LanRequestEvent): Promise<LanResponsePayload> => {
    try {
      const method = (event.method || 'GET').toUpperCase();
      const path = event.path || '/';
      if (method === 'OPTIONS') {
        return { status: 204, headers: { ...CORS_HEADERS, 'content-type': 'text/plain; charset=utf-8' }, bodyText: '' };
      }
      if (path === '/pk/health' && method === 'GET') {
        room.tick();
        const info = room.snapshotFor(null);
        return json(200, { ok: true, app: 'shifen-pk', phase: info.room.phase, players: info.players.length });
      }
      if (path === '/pk/join' && method === 'POST') {
        const body = parseBody(event);
        if (!body.ok) return json(400, { ok: false, error: body.error });
        const result = room.join(body.value.name);
        if (!result.ok) return json(200, { ok: false, error: result.error });
        return json(200, {
          ok: true,
          playerId: result.playerId,
          token: result.token,
          name: result.name,
          snapshot: room.snapshotFor(result.token),
        });
      }
      if (path === '/pk/state' && method === 'GET') {
        const token = event.query?.token || '';
        room.tick();
        const playerId = room.getPlayerIdByToken(token);
        if (!playerId) return json(401, { ok: false, error: '房间已关闭或连接已失效。' });
        return json(200, { ok: true, snapshot: room.snapshotFor(token) });
      }
      if (path === '/pk/leave' && method === 'POST') {
        const body = parseBody(event);
        if (!body.ok) return json(400, { ok: false, error: body.error });
        const token = typeof body.value.token === 'string' ? body.value.token : '';
        const result = room.leave(token);
        if (!result.ok) return json(401, { ok: false, error: result.error });
        return json(200, { ok: true });
      }
      if (path === '/pk/answer' && method === 'POST') {
        const body = parseBody(event);
        if (!body.ok) return json(400, { ok: false, error: body.error });
        const token = typeof body.value.token === 'string' ? body.value.token : '';
        const playerId = room.getPlayerIdByToken(token);
        if (!playerId) return json(401, { ok: false, error: '房间已关闭或连接已失效，请重新加入。' });
        const qid = typeof body.value.qid === 'string' ? body.value.qid : '';
        if (!qid) return json(400, { ok: false, error: '缺少题目 id。' });
        const result = room.answer(playerId, qid, body.value.choice);
        if (!result.ok) return json(200, { ok: false, error: result.error });
        return json(200, { ...result, snapshot: room.snapshotFor(token) });
      }
      return json(404, { ok: false, error: '接口不存在。' });
    } catch (e) {
      return json(500, { ok: false, error: '主机处理请求时出错，请让房主重开房间。' });
    }
  };
}
