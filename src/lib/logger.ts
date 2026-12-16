import { APP_NAME, APP_VERSION } from '../config';

/**
 * 拾分 · 运行日志
 *
 * - 纯本地：日志只保存在当前设备 localStorage（key: shifen.logs.v1），不上传；
 * - 只留最近 500 条，超出自动淘汰最旧的；写入失败（存储满/隐私模式）时自动裁剪重试，不影响业务；
 * - 元数据会做脱敏（API Key、token、Authorization、提示词/消息正文等不会落盘），字符串会截断；
 * - 通过 subscribeLogs / getLogs 供 React（useSyncExternalStore）实时展示；
 * - 不主动 console.error，避免改变原有控制台行为；全局未捕获错误另由 initGlobalLogging 记录。
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogCategory = 'app' | 'route' | 'ai' | 'bank' | 'backup' | 'pk' | 'study' | 'test' | 'exam' | 'storage' | 'error';

export interface LogEntry {
  id: string;
  at: number;
  level: LogLevel;
  category: LogCategory;
  message: string;
  meta?: Record<string, unknown>;
  /** 每次页面启动/进程启动生成的短 id，用于区分不同运行会话 */
  session: string;
  appVersion: string;
}

export const LOG_STORAGE_KEY = 'shifen.logs.v1';
export const MAX_LOG_ENTRIES = 500;

export const LOG_LEVEL_LABEL: Record<LogLevel, string> = {
  debug: '调试',
  info: '信息',
  warn: '警告',
  error: '错误',
};

export const LOG_CATEGORY_LABEL: Record<LogCategory, string> = {
  app: '应用',
  route: '页面',
  ai: 'AI',
  bank: '题库',
  backup: '备份',
  pk: '局域网 PK',
  study: '背记',
  test: '即时测试',
  exam: '考试',
  storage: '存储',
  error: '全局错误',
};

const CATEGORY_SET = new Set<string>(Object.keys(LOG_CATEGORY_LABEL));
const LEVEL_SET = new Set<string>(['debug', 'info', 'warn', 'error']);

const SENSITIVE_KEY = /(api[-_]?key|authorization|token|password|passwd|secret|prompt|messages|content|answer|choice|payload|body|apikey)/i;

function makeSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
      return `s-${crypto.randomUUID().slice(0, 8)}`;
    }
  } catch {
    // ignore
  }
  return `s-${Math.random().toString(36).slice(2, 10)}`;
}

const sessionId = makeSessionId();
let idSeq = 0;
let entries: LogEntry[] = [];
const listeners = new Set<() => void>();
let storageLoaded = false;
let globalHandlersInstalled = false;

function getStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.length > 600 ? `${value.slice(0, 600)}…（已截断）` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) {
    return { name: value.name, message: value.message.slice(0, 400) };
  }
  if (depth >= 4) return '[层级过深，已省略]';
  if (Array.isArray(value)) {
    return value.slice(0, 30).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const obj = value as Record<string, unknown>;
    let count = 0;
    for (const key of Object.keys(obj)) {
      if (count >= 30) {
        out['…'] = '字段过多，已省略';
        break;
      }
      count++;
      out[key] = SENSITIVE_KEY.test(key) ? '[已脱敏]' : sanitizeValue(obj[key], depth + 1);
    }
    return out;
  }
  return String(value);
}

function sanitizeMeta(meta: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const safe = sanitizeValue(meta, 0);
  return safe && typeof safe === 'object' && !Array.isArray(safe) ? (safe as Record<string, unknown>) : undefined;
}

function isValidEntry(v: unknown): v is LogEntry {
  if (!v || typeof v !== 'object') return false;
  const e = v as Partial<LogEntry>;
  return (
    typeof e.at === 'number' &&
    typeof e.level === 'string' &&
    LEVEL_SET.has(e.level) &&
    typeof e.category === 'string' &&
    CATEGORY_SET.has(e.category) &&
    typeof e.message === 'string' &&
    typeof e.id === 'string'
  );
}

function ensureLoaded() {
  if (storageLoaded) return;
  storageLoaded = true;
  const storage = getStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(LOG_STORAGE_KEY);
    if (!raw) return;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return;
    entries = arr
      .filter(isValidEntry)
      .slice(-MAX_LOG_ENTRIES)
      .map((e) => ({ ...e, session: typeof e.session === 'string' ? e.session : 'legacy', appVersion: e.appVersion || 'unknown' }));
  } catch {
    entries = [];
  }
}

function persist() {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(LOG_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // 存储空间不足/被禁用：裁掉一半再试，避免影响正常使用
    try {
      entries = entries.slice(-Math.floor(MAX_LOG_ENTRIES / 2));
      storage.setItem(LOG_STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // 仍失败就只在内存里保留本次日志
    }
  }
}

function emit() {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // 某个订阅者异常不影响其他订阅者
    }
  }
}

export function logEvent(level: LogLevel, category: LogCategory, message: string, meta?: Record<string, unknown>): void {
  ensureLoaded();
  const safeMeta = sanitizeMeta(meta);
  const entry: LogEntry = {
    id: `${sessionId}-${++idSeq}`,
    at: Date.now(),
    level,
    category,
    message: String(message ?? '').slice(0, 500),
    ...(safeMeta && Object.keys(safeMeta).length ? { meta: safeMeta } : {}),
    session: sessionId,
    appVersion: APP_VERSION,
  };
  entries = [...entries, entry];
  if (entries.length > MAX_LOG_ENTRIES) entries = entries.slice(-MAX_LOG_ENTRIES);
  persist();
  emit();
}

export const logger = {
  debug: (category: LogCategory, message: string, meta?: Record<string, unknown>) => logEvent('debug', category, message, meta),
  info: (category: LogCategory, message: string, meta?: Record<string, unknown>) => logEvent('info', category, message, meta),
  warn: (category: LogCategory, message: string, meta?: Record<string, unknown>) => logEvent('warn', category, message, meta),
  error: (category: LogCategory, message: string, meta?: Record<string, unknown>) => logEvent('error', category, message, meta),
};

/** 返回稳定数组引用；仅在日志变化时替换，配合 useSyncExternalStore。 */
export function getLogs(): readonly LogEntry[] {
  ensureLoaded();
  return entries;
}

export function subscribeLogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function clearLogs(): void {
  ensureLoaded();
  entries = [];
  const storage = getStorage();
  if (storage) {
    try {
      storage.removeItem(LOG_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  emit();
}

export function getCurrentLogSessionId(): string {
  return sessionId;
}

function pad(n: number, len = 2): string {
  return String(n).padStart(len, '0');
}

export function formatLogTime(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

export function formatLogLine(entry: LogEntry): string {
  const meta = entry.meta && Object.keys(entry.meta).length ? ` ${JSON.stringify(entry.meta)}` : '';
  return `${formatLogTime(entry.at)} [${entry.level.toUpperCase()}] [${entry.category}] ${entry.message}${meta} (${entry.session})`;
}

/** 生成可复制/导出的日志文本；传入 list 则只包含该列表（例如页面当前筛选结果）。 */
export function exportLogsText(list?: readonly LogEntry[]): string {
  ensureLoaded();
  const source = list ?? entries;
  const lines = source.map(formatLogLine).join('\n');
  const header = [
    `${APP_NAME} · 系统日志`,
    `应用版本：${APP_VERSION}`,
    `导出时间：${formatLogTime(Date.now())}`,
    `当前会话：${sessionId}`,
    `条目数：${source.length}（最多保留 ${MAX_LOG_ENTRIES} 条）`,
    '说明：日志只保存在本机，已脱敏，不含 API Key、token 或提示词正文。',
    '----------------------------------------',
  ].join('\n');
  return `${header}\n${lines}${lines ? '\n' : ''}`;
}

/**
 * 安装全局错误捕获（只安装一次）。在 main.tsx 启动时调用；
 * 捕获未处理的脚本错误与 Promise 拒绝，写入系统日志并进入「全局错误」分类。
 */
export function initGlobalLogging(): void {
  if (globalHandlersInstalled) return;
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  globalHandlersInstalled = true;
  window.addEventListener('error', (event) => {
    try {
      logger.error('error', '未捕获的脚本错误', {
        message: event.message || 'Unknown error',
        source: event.filename ? String(event.filename).split('/').pop() : undefined,
        line: event.lineno,
        col: event.colno,
      });
    } catch {
      // ignore
    }
  });
  window.addEventListener('unhandledrejection', (event) => {
    try {
      const reason = event.reason;
      logger.error('error', '未处理的 Promise 拒绝', {
        message: reason instanceof Error ? reason.message : String(reason ?? 'Unknown rejection'),
      });
    } catch {
      // ignore
    }
  });
}
