import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { PkAnswerFeedback, PkJoinSuccess, PkSnapshot } from './pkEngine';

/** 把用户输入的「192.168.1.5:8787」「http://…」规范成主机根地址。 */
export function normalizeHostAddress(raw: string): { ok: true; baseUrl: string } | { ok: false; error: string } {
  let s = raw.trim();
  if (!s) return { ok: false, error: '请填写房主手机上显示的地址，例如 192.168.1.5:8787。' };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return { ok: false, error: '地址格式不正确。请填「IP:端口」，例如 192.168.1.5:8787。' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, error: '地址只支持 http:// 或 https://。' };
  if (!url.hostname) return { ok: false, error: '地址里缺少主机 IP。' };
  if (!url.port) return { ok: false, error: '地址要带端口，例如 192.168.1.5:12345（房主页面地址冒号后的数字）。' };
  if (url.username || url.password) return { ok: false, error: '地址不要带用户名密码。' };
  if (url.pathname && url.pathname !== '/' && url.pathname !== '') {
    return { ok: false, error: '只填主机地址和端口即可（如 192.168.1.5:8787），不要带 /pk 等路径。' };
  }
  return { ok: true, baseUrl: `${url.protocol}//${url.host}` };
}

interface HttpResult {
  status: number;
  data: unknown;
}

async function request(baseUrl: string, path: string, method: 'GET' | 'POST', body?: unknown): Promise<HttpResult> {
  const url = `${baseUrl}${path}`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (Capacitor.isNativePlatform()) {
    const res =
      method === 'GET'
        ? await CapacitorHttp.get({ url, headers, connectTimeout: 6000, readTimeout: 12000 })
        : await CapacitorHttp.post({ url, headers, data: body ?? {}, connectTimeout: 6000, readTimeout: 12000 });
    let data = res.data;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch {
        // 保留原始文本，下面统一报错
      }
    }
    return { status: res.status, data };
  }
  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

function describeNetworkError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? '');
  const hint =
    '确认房主 App 还开着、两台设备在同一个 Wi‑Fi/热点，地址带 :端口；房主用手机热点时请用 192.168.x.x 热点地址（10.x/172.x 可能是校园网或移动数据地址）。网络还是不稳可直接改用「同屏双人」。';
  if (/abort|timeout|timed out/i.test(raw)) return `连接主机超时。${hint}`;
  return `连不上主机。${hint}`;
}

export interface PkSnapshotResult {
  ok: true;
  snapshot: PkSnapshot;
}
export interface PkErrorResult {
  ok: false;
  error: string;
}

export class PkClient {
  readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  private async call(path: string, method: 'GET' | 'POST', body?: unknown): Promise<{ status: number; data: unknown }> {
    try {
      return await request(this.baseUrl, path, method, body);
    } catch (e) {
      throw new PkNetworkError(describeNetworkError(e));
    }
  }

  async join(name: string): Promise<(PkJoinSuccess & { snapshot: PkSnapshot }) | PkErrorResult> {
    let r: { status: number; data: unknown };
    try {
      r = await this.call('/pk/join', 'POST', { name: name.trim() });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : '连不上主机。' };
    }
    const data = r.data as Record<string, unknown> | null;
    if (r.status === 200 && data && data.ok === true && typeof data.token === 'string' && typeof data.playerId === 'string') {
      return {
        ok: true,
        playerId: data.playerId,
        token: data.token,
        name: typeof data.name === 'string' ? data.name : name.trim(),
        snapshot: data.snapshot as PkSnapshot,
      };
    }
    return { ok: false, error: typeof data?.error === 'string' ? data.error : `主机返回异常（HTTP ${r.status}）。` };
  }

  async state(token: string): Promise<PkSnapshotResult | PkErrorResult> {
    let r: { status: number; data: unknown };
    try {
      r = await this.call(`/pk/state?token=${encodeURIComponent(token)}`, 'GET');
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : '连不上主机。' };
    }
    const data = r.data as Record<string, unknown> | null;
    if (r.status === 200 && data && data.ok === true && data.snapshot) {
      return { ok: true, snapshot: data.snapshot as PkSnapshot };
    }
    if (r.status === 401) return { ok: false, error: '房主已关闭房间或本局连接失效，请重新加入。' };
    return { ok: false, error: typeof data?.error === 'string' ? data.error : `主机返回异常（HTTP ${r.status}）。` };
  }

  async leave(token: string): Promise<{ ok: true } | PkErrorResult> {
    try {
      const r = await this.call('/pk/leave', 'POST', { token });
      const data = r.data as Record<string, unknown> | null;
      if (r.status === 200 && data && data.ok === true) return { ok: true };
      return { ok: false, error: typeof data?.error === 'string' ? data.error : '离开房间失败。' };
    } catch {
      return { ok: false, error: '连不上主机。' };
    }
  }

  async answer(
    token: string,
    qid: string,
    choice: string[],
  ): Promise<(PkAnswerFeedback & { snapshot?: PkSnapshot }) | PkErrorResult> {
    let r: { status: number; data: unknown };
    try {
      r = await this.call('/pk/answer', 'POST', { token, qid, choice });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : '提交答案失败。' };
    }
    const data = r.data as Record<string, unknown> | null;
    if (data && data.ok === true) {
      return {
        ok: true,
        qid: String(data.qid ?? qid),
        correct: !!data.correct,
        correctAnswer: Array.isArray(data.correctAnswer) ? data.correctAnswer.map(String) : [],
        explanation: typeof data.explanation === 'string' ? data.explanation : '',
        answered: Number(data.answered ?? 0),
        total: Number(data.total ?? 0),
        finished: !!data.finished,
        ...(data.snapshot ? { snapshot: data.snapshot as PkSnapshot } : {}),
      };
    }
    if (r.status === 401) return { ok: false, error: '连接已失效，请重新加入房间。' };
    return { ok: false, error: typeof data?.error === 'string' ? data.error : `提交失败（HTTP ${r.status}）。` };
  }
}

export class PkNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PkNetworkError';
  }
}
