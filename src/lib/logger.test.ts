import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { APP_VERSION } from '../config';
import {
  LOG_STORAGE_KEY,
  MAX_LOG_ENTRIES,
  clearLogs,
  exportLogsText,
  formatLogLine,
  getCurrentLogSessionId,
  getLogs,
  logger,
  subscribeLogs,
} from './logger';

const backing = new Map<string, string>();
const stubStorage = {
  getItem: (key: string) => backing.get(key) ?? null,
  setItem: (key: string, value: string) => {
    backing.set(key, String(value));
  },
  removeItem: (key: string) => {
    backing.delete(key);
  },
  clear: () => backing.clear(),
  key: (index: number) => [...backing.keys()][index] ?? null,
  get length() {
    return backing.size;
  },
} as Storage;

beforeEach(() => {
  backing.clear();
  Object.defineProperty(globalThis, 'localStorage', { value: stubStorage, configurable: true });
  clearLogs();
});

afterEach(() => {
  clearLogs();
});

describe('运行日志', () => {
  it('记录级别/分类/消息，通知订阅者，并可导出文本', () => {
    let fired = 0;
    const unsubscribe = subscribeLogs(() => fired++);
    logger.info('app', '应用启动', { version: APP_VERSION, platform: 'web' });
    logger.warn('ai', 'AI 连接测试失败', { model: 'x' });
    unsubscribe();
    logger.error('error', '未捕获的脚本错误', { message: 'boom' });

    const logs = getLogs();
    expect(logs).toHaveLength(3);
    expect(fired).toBe(2);
    expect(logs[0]).toMatchObject({ level: 'info', category: 'app', message: '应用启动' });
    expect(logs[0].appVersion).toBe(APP_VERSION);
    expect(logs[0].session).toBe(getCurrentLogSessionId());
    expect(logs[2]).toMatchObject({ level: 'error', category: 'error' });

    const text = exportLogsText();
    expect(text).toContain('拾分 · 系统日志');
    expect(text).toContain(`应用版本：${APP_VERSION}`);
    expect(text).toContain('应用启动');
    expect(text).toContain('[ERROR] [error] 未捕获的脚本错误');
    expect(formatLogLine(logs[1])).toContain('[WARN] [ai] AI 连接测试失败');
  });

  it('元数据脱敏：API Key/token/prompt 等不会进入日志，长文本会截断', () => {
    logger.info('ai', 'AI 请求开始', {
      model: 'deepseek-chat',
      endpoint: 'api.deepseek.com',
      apiKey: 'sk-should-not-leak',
      authorization: 'Bearer secret',
      token: 'tok-123',
      messages: [{ role: 'user', content: '隐私题目正文' }],
      prompt: '系统提示词',
      answer: '标准答案',
      content: '对话正文',
      nested: { safe: 'ok', password: 'p@ss' },
      long: 'x'.repeat(900),
    });
    const entry = getLogs().at(-1)!;
    const blob = JSON.stringify(entry);
    expect(blob).not.toContain('sk-should-not-leak');
    expect(blob).not.toContain('Bearer secret');
    expect(blob).not.toContain('tok-123');
    expect(blob).not.toContain('隐私题目正文');
    expect(blob).not.toContain('p@ss');
    expect(entry.meta?.apiKey).toBe('[已脱敏]');
    expect(entry.meta?.token).toBe('[已脱敏]');
    expect(entry.meta?.messages).toBe('[已脱敏]');
    expect(entry.meta?.prompt).toBe('[已脱敏]');
    expect(entry.meta?.nested).toEqual({ safe: 'ok', password: '[已脱敏]' });
    expect(String(entry.meta?.long)).toContain('已截断');
    expect(String(entry.meta?.long).length).toBeLessThan(700);
  });

  it(`最多保留最近 ${MAX_LOG_ENTRIES} 条`, () => {
    for (let i = 0; i < MAX_LOG_ENTRIES + 12; i++) logger.debug('study', `msg-${i}`);
    const logs = getLogs();
    expect(logs).toHaveLength(MAX_LOG_ENTRIES);
    expect(logs[0].message).toBe('msg-12');
    expect(logs.at(-1)!.message).toBe(`msg-${MAX_LOG_ENTRIES + 11}`);
  });

  it('持久化到 localStorage，清空后同时清除存储', () => {
    logger.info('backup', '学习数据已导出', { bytes: 123 });
    const raw = backing.get(LOG_STORAGE_KEY);
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].message).toBe('学习数据已导出');

    clearLogs();
    expect(getLogs()).toHaveLength(0);
    expect(backing.has(LOG_STORAGE_KEY)).toBe(false);
  });

  it('exportLogsText(list) 只导出指定列表并反映条数', () => {
    logger.info('app', '一');
    logger.info('app', '二');
    logger.info('app', '三');
    const subset = getLogs().slice(1);
    const text = exportLogsText(subset);
    expect(text).toContain('条目数：2');
    expect(text).not.toContain('[INFO] [app] 一');
    expect(text).toContain('[INFO] [app] 二');
    expect(text).toContain('[INFO] [app] 三');
  });
});
