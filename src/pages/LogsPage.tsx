import React, { useMemo, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { Check, CircleAlert, Copy, Download, FileText, Info, Search, Trash2 } from 'lucide-react';
import { APP_VERSION } from '../config';
import { useToast } from '../components/Toast';
import { copyText } from '../lib/clipboard';
import { exportTextFile } from '../lib/fileExport';
import {
  LOG_CATEGORY_LABEL,
  LOG_LEVEL_LABEL,
  MAX_LOG_ENTRIES,
  clearLogs,
  exportLogsText,
  formatLogTime,
  getCurrentLogSessionId,
  getLogs,
  logger,
  subscribeLogs,
} from '../lib/logger';
import type { LogCategory, LogEntry, LogLevel } from '../lib/logger';

const LEVELS: LogLevel[] = ['error', 'warn', 'info', 'debug'];
const CATEGORIES = Object.keys(LOG_CATEGORY_LABEL) as LogCategory[];

function buildCopyText(entries: readonly LogEntry[]): string {
  return exportLogsText(entries);
}

function LogRow({ entry, currentSession }: { entry: LogEntry; currentSession: string }) {
  return (
    <article className={`log-row level-${entry.level}`} data-testid="log-row">
      <div className="log-row-head">
        <time className="log-time" dateTime={new Date(entry.at).toISOString()}>
          {formatLogTime(entry.at)}
        </time>
        <span className={`log-level log-level-${entry.level}`}>{LOG_LEVEL_LABEL[entry.level]}</span>
        <span className="log-category">{LOG_CATEGORY_LABEL[entry.category] || entry.category}</span>
        {entry.session === currentSession && <span className="log-current-tag">本次会话</span>}
        <span className="log-session">v{entry.appVersion} · {entry.session}</span>
      </div>
      <div className="log-message">{entry.message}</div>
      {entry.meta && Object.keys(entry.meta).length > 0 && (
        <details className="log-meta" open={entry.level === 'error'}>
          <summary>详情</summary>
          <pre>{JSON.stringify(entry.meta, null, 2)}</pre>
        </details>
      )}
    </article>
  );
}

/**
 * 系统日志页（/logs）：展示 localStorage 中的运行日志，可筛选、搜索、复制、导出、清空。
 * 日志本身不包含 API Key / token / 提示词正文；仅保存在本机，不随学习备份导出。
 */
export function LogsPage() {
  const { toast } = useToast();
  const logs = useSyncExternalStore(subscribeLogs, getLogs, getLogs);
  const currentSession = getCurrentLogSessionId();
  const [levelFilter, setLevelFilter] = useState<'all' | LogLevel>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | LogCategory>('all');
  const [query, setQuery] = useState('');
  const [onlySession, setOnlySession] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const counts = useMemo(() => {
    const byLevel: Record<LogLevel, number> = { debug: 0, info: 0, warn: 0, error: 0 };
    for (const e of logs) byLevel[e.level]++;
    return {
      byLevel,
      total: logs.length,
      session: logs.filter((e) => e.session === currentSession).length,
    };
  }, [logs, currentSession]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const result: LogEntry[] = [];
    for (let i = logs.length - 1; i >= 0; i--) {
      const e = logs[i];
      if (levelFilter !== 'all' && e.level !== levelFilter) continue;
      if (categoryFilter !== 'all' && e.category !== categoryFilter) continue;
      if (onlySession && e.session !== currentSession) continue;
      if (q) {
        const haystack = `${e.message} ${e.category} ${e.level} ${e.meta ? JSON.stringify(e.meta) : ''}`.toLowerCase();
        if (!haystack.includes(q)) continue;
      }
      result.push(e);
    }
    return result;
  }, [logs, levelFilter, categoryFilter, onlySession, query, currentSession]);

  const filterActive = levelFilter !== 'all' || categoryFilter !== 'all' || !!query.trim() || onlySession;

  async function handleCopy() {
    if (!filtered.length) {
      toast('当前列表没有日志可复制。', 'info');
      return;
    }
    const ok = await copyText(buildCopyText(filtered));
    if (ok) {
      setCopied(true);
      toast(`已复制 ${filtered.length} 条日志。`, 'success');
      logger.info('app', '系统日志已复制', { count: filtered.length, filtered: filterActive });
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      toast('复制失败，请尝试导出文件或减少筛选范围。', 'error');
    }
  }

  async function handleExport() {
    if (!filtered.length) {
      toast('当前列表没有日志可导出。', 'info');
      return;
    }
    setLocalError(null);
    setExporting(true);
    const d = new Date();
    const date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const content = buildCopyText(filtered);
    const result = await exportTextFile({
      filename: `shifen-logs-${date}.log`,
      webFilename: `拾分-系统日志-${date}.log`,
      content,
      mime: 'text/plain;charset=utf-8',
      shareTitle: '拾分 · 系统日志',
      shareText: `拾分系统日志（${date}，${filtered.length} 条）`,
      dialogTitle: '保存或分享系统日志',
    });
    setExporting(false);
    if (result.ok) {
      if (result.target === 'documents') {
        toast(`系统日志已保存到系统「文档」：shifen-logs-${date}.log`);
      } else if (result.target === 'share') {
        toast('系统日志已生成，请在系统分享面板中保存文件。');
      } else {
        toast(`系统日志已导出：拾分-系统日志-${date}.log`);
      }
      logger.info('app', '系统日志已导出', { count: filtered.length, target: result.target, filtered: filterActive });
    } else {
      const message = `导出系统日志失败：${result.error || '未知错误'}`;
      setLocalError(message);
      toast('导出系统日志失败，请重试或改用复制。', 'error');
      logger.error('app', '系统日志导出失败', { error: result.error || 'unknown' });
    }
  }

  function handleClear() {
    clearLogs();
    setConfirmClear(false);
    setLocalError(null);
    toast('系统日志已清空。', 'success');
  }

  function resetFilters() {
    setLevelFilter('all');
    setCategoryFilter('all');
    setQuery('');
    setOnlySession(false);
  }

  return (
    <div className="page logs-page">
      <header className="logs-head">
        <div className="logs-head-copy">
          <span className="logs-kicker">
            <FileText size={14} /> 诊断 · 仅本机保存
          </span>
          <h1>系统日志</h1>
          <p>
            记录应用启动、页面切换、AI 请求、题库导入、备份、局域网 PK、存储与全局错误的运行信息，方便排查问题。
            日志已脱敏，不包含 API Key、token 或提示词正文；只保存在当前设备，不上传、不随学习备份导出。
          </p>
        </div>
        <div className="logs-head-actions">
          <button type="button" className="btn btn-ghost" onClick={handleCopy} data-testid="logs-copy" disabled={!filtered.length}>
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? '已复制' : '复制当前列表'}
          </button>
          <button type="button" className="btn btn-soft" onClick={() => void handleExport()} data-testid="logs-export" disabled={!filtered.length || exporting}>
            <Download size={16} />
            {exporting ? '正在导出…' : '导出当前列表'}
          </button>
          {confirmClear ? (
            <span className="logs-clear-confirm">
              <span>清空全部日志？</span>
              <button type="button" className="btn btn-danger btn-sm" onClick={handleClear} data-testid="logs-clear-confirm">
                确认清空
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmClear(false)}>
                取消
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="btn btn-ghost logs-clear-btn"
              onClick={() => setConfirmClear(true)}
              data-testid="logs-clear"
              disabled={!logs.length}
            >
              <Trash2 size={16} /> 清空
            </button>
          )}
        </div>
      </header>

      <div className="logs-summary">
        <div className="logs-stat">
          <span className="logs-stat-label">当前日志</span>
          <strong data-testid="logs-total">{counts.total}</strong>
          <small>/ {MAX_LOG_ENTRIES} 条（保留最近）</small>
        </div>
        <div className="logs-stat logs-stat-error">
          <span className="logs-stat-label">错误</span>
          <strong>{counts.byLevel.error}</strong>
          <small>error</small>
        </div>
        <div className="logs-stat logs-stat-warn">
          <span className="logs-stat-label">警告</span>
          <strong>{counts.byLevel.warn}</strong>
          <small>warn</small>
        </div>
        <div className="logs-stat">
          <span className="logs-stat-label">本次会话</span>
          <strong>{counts.session}</strong>
          <small>{currentSession}</small>
        </div>
        <div className="logs-stat">
          <span className="logs-stat-label">应用版本</span>
          <strong>v{APP_VERSION}</strong>
          <small>version</small>
        </div>
      </div>

      {localError && (
        <div className="logs-alert" role="alert">
          <CircleAlert size={17} />
          <span>{localError}</span>
        </div>
      )}

      <section className="card logs-card">
        <div className="logs-toolbar">
          <div className="logs-levels" role="group" aria-label="按级别筛选">
            <button
              type="button"
              className={`logs-chip ${levelFilter === 'all' ? 'active' : ''}`}
              aria-pressed={levelFilter === 'all'}
              onClick={() => setLevelFilter('all')}
            >
              全部 <em>{counts.total}</em>
            </button>
            {LEVELS.map((level) => (
              <button
                key={level}
                type="button"
                className={`logs-chip level-${level} ${levelFilter === level ? 'active' : ''}`}
                aria-pressed={levelFilter === level}
                onClick={() => setLevelFilter(level)}
              >
                {LOG_LEVEL_LABEL[level]} <em>{counts.byLevel[level]}</em>
              </button>
            ))}
          </div>
          <div className="logs-filters">
            <label className="logs-field">
              <span>分类</span>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as 'all' | LogCategory)}
                data-testid="logs-category"
              >
                <option value="all">全部分类</option>
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {LOG_CATEGORY_LABEL[cat]}
                  </option>
                ))}
              </select>
            </label>
            <label className="logs-search">
              <Search size={15} />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索消息或详情…"
                aria-label="搜索日志"
                data-testid="logs-search"
              />
            </label>
            <label className="logs-session-check">
              <input type="checkbox" checked={onlySession} onChange={(e) => setOnlySession(e.target.checked)} />
              只看本次会话
            </label>
          </div>
        </div>

        <div className="logs-result-bar">
          <span>
            当前列表 <strong>{filtered.length}</strong> 条{filterActive ? '（已筛选）' : ''}
            {filterActive && (
              <button type="button" className="logs-reset" onClick={resetFilters}>
                清除筛选
              </button>
            )}
          </span>
          <span>
            <Info size={13} /> 新日志会实时出现在顶部；错误条目默认展开详情
          </span>
        </div>

        {filtered.length ? (
          <div className="logs-list" data-testid="logs-list">
            {filtered.map((entry) => (
              <LogRow key={entry.id} entry={entry} currentSession={currentSession} />
            ))}
          </div>
        ) : (
          <div className="logs-empty" data-testid="logs-empty">
            <FileText size={24} />
            <strong>{logs.length ? '当前筛选下没有日志' : '还没有运行日志'}</strong>
            <p>
              {logs.length
                ? '试试放宽级别/分类或清空搜索词。'
                : '使用背记、测试、AI、题库导入、局域网 PK 或备份后，这里会实时记录关键事件；应用启动与页面切换也会写入。'}
            </p>
            {filterActive && (
              <button type="button" className="btn btn-soft btn-sm" onClick={resetFilters}>
                清除筛选
              </button>
            )}
          </div>
        )}
      </section>

      <p className="logs-footnote">
        <CircleAlert size={14} />
        日志是排障用的本地运行记录，不是学习数据；清空/卸载 App/清除站点数据都会丢失，且不会随「学习数据备份」迁移。需要反馈问题时，请复制或导出当前列表，并先自行检查是否包含不想公开的昵称/地址等信息。
        <Link to="/" className="text-link">
          返回首页
        </Link>
      </p>
    </div>
  );
}
