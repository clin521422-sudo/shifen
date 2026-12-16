import React from 'react';
import { STORAGE_KEY } from '../store';
import { logger } from '../lib/logger';

interface State {
  error: Error | null;
}

/**
 * 最后一道兜底：即使某个页面被异常数据/意外 bug 打崩，也给出可恢复界面，而不是白屏。
 * - 刷新页面：通常可以直接恢复；
 * - 下载原始数据：把 localStorage 里的原始 JSON 存下来，便于人工修复或备份；
 * - 清空本地数据并重启：兜底恢复入口（会丢失未备份数据）。
 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // 保留到控制台，方便定位；同时写入系统日志，便于用户导出反馈；不要在这里清理用户数据
    console.error('拾分页面渲染出错：', error, info.componentStack);
    logger.error('error', '页面渲染异常', {
      message: error.message,
      stack: (error.stack || '').split('\n').slice(0, 5).join(' | '),
      componentStack: (info.componentStack || '').split('\n').slice(0, 6).join(' | '),
    });
  }

  downloadRaw() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) ?? '{}';
      const blob = new Blob([raw], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `拾分-原始数据-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // 无法读取 localStorage 时忽略下载
    }
  }

  clearAndReload() {
    if (!window.confirm('清空本机学习数据并重新打开？此操作无法撤销，建议先下载原始数据。')) return;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    window.location.href = '/';
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="fatal-screen" role="alert">
        <div className="fatal-card">
          <div className="fatal-eyebrow">页面出了点问题</div>
          <h1>拾分没能画出这一页</h1>
          <p>
            可能是某条本地数据不完整，或页面遇到了意外错误。你的学习数据仍保存在这台设备上，没有自动清空。
          </p>
          <div className="fatal-actions">
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
              刷新页面
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => this.downloadRaw()}>
              下载原始数据
            </button>
            <button type="button" className="btn btn-danger" onClick={() => this.clearAndReload()}>
              清空本地数据并重启
            </button>
          </div>
          <details className="fatal-detail">
            <summary>错误信息（供排查）</summary>
            <pre>{String(this.state.error?.message || this.state.error)}</pre>
          </details>
        </div>
      </div>
    );
  }
}
