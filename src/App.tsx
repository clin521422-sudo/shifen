import React, { useEffect } from 'react';
import { Link, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { Capacitor, SystemBars, SystemBarsStyle, registerPlugin } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { RefreshCw } from 'lucide-react';
import { useBank } from './bank';
import { useApp } from './store';
import { AppShell } from './components/AppShell';
import { HomePage } from './pages/HomePage';
import { StudyPage } from './pages/StudyPage';
import { BrowsePage } from './pages/BrowsePage';
import { ProgramPage } from './pages/ProgramPage';
import { TestPage } from './pages/TestPage';
import { ExamPage } from './pages/ExamPage';
import { ExamRunPage } from './pages/ExamRunPage';
import { ExamResultPage } from './pages/ExamResultPage';
import { WrongBookPage } from './pages/WrongBookPage';
import { StatsPage } from './pages/StatsPage';
import { BanksPage } from './pages/BanksPage';
import { PkPage } from './pages/PkPage';
import { LogsPage } from './pages/LogsPage';
import { EmptyState } from './components/EmptyState';
import { IS_SP_EDITION, APP_NAME } from './config';

interface SystemChromePlugin {
  setWindowBackground(options: { color: string }): Promise<void>;
}
const SystemChrome = registerPlugin<SystemChromePlugin>('SystemChrome');

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [pathname]);
  return null;
}

// 查询参数变化时强制重建页面，避免残留上一轮的会话/总结状态
function StudyRoute() {
  const { search } = useLocation();
  return <StudyPage key={search} />;
}
function TestRoute() {
  const { search } = useLocation();
  return <TestPage key={search} />;
}
function ProgramRoute() {
  const { qid } = useParams<{ qid?: string }>();
  return <ProgramPage key={qid || 'list'} />;
}
function BrowseRoute() {
  const { subjectId } = useParams<{ subjectId?: string }>();
  return <BrowsePage key={subjectId || 'all'} />;
}
function ExamResultRoute() {
  const { examId } = useParams<{ examId?: string }>();
  return <ExamResultPage key={examId || 'none'} />;
}

function BrandSeal() {
  if (IS_SP_EDITION) {
    return (
      <span className="brand-seal splash-seal sp-splash-seal" aria-hidden="true">
        <img src="/sp/art/avatar.png" alt="" />
      </span>
    );
  }
  return (
    <span className="brand-seal splash-seal" aria-hidden="true">
      拾
    </span>
  );
}

function SplashScreen() {
  return (
    <div className={`splash-screen ${IS_SP_EDITION ? 'sp-splash-screen' : ''}`}>
      <div className="splash-mark">
        <BrandSeal />
      </div>
      <div className="splash-name">{APP_NAME}</div>
      <div className="splash-tagline">把不会的，变成会的。</div>
      {IS_SP_EDITION && <div className="sp-splash-edition">SPECIAL EDITION</div>}
      <div className="splash-loader">
        <span />
        <span />
        <span />
      </div>
      <div className="splash-note">正在整理题库…</div>
    </div>
  );
}

function ErrorScreen({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  return (
    <div className="splash-screen error-screen">
      <div className="splash-mark">
        <BrandSeal />
      </div>
      <div className="splash-name">{APP_NAME}</div>
      <h1 className="error-title">题库没有加载出来</h1>
      <p className="error-desc">
        {message || '没有找到题库文件。'}
        <br />
        请确认已经运行过 <code>npm run build</code>，并通过 <code>npm run serve</code> 或启动脚本打开。
      </p>
      <button type="button" className="btn btn-primary" onClick={onRetry}>
        <RefreshCw size={16} />
        重新加载
      </button>
    </div>
  );
}

function NotFoundPage() {
  return (
    <div className="page">
      <div className="card">
        <EmptyState
          icon={RefreshCw}
          title="这个页面走丢了"
          description="可能是链接写错了，或者页面已经移动。回到首页，继续今天的复习吧。"
          action={
            <Link to="/" className="btn btn-primary">
              回到首页
            </Link>
          }
        />
      </div>
    </div>
  );
}

export default function App() {
  const bank = useBank();
  const { state } = useApp();

  useEffect(() => {
    document.documentElement.dataset.theme = state.settings.theme;
    document.documentElement.style.colorScheme = state.settings.theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    const metaColor = IS_SP_EDITION
      ? state.settings.theme === 'dark'
        ? '#0F1728'
        : '#1E2B45'
      : state.settings.theme === 'dark'
        ? '#0b1411'
        : '#13261f';
    if (meta) meta.setAttribute('content', metaColor);
    // Android 原生：系统栏图标明暗 + 窗口背景跟随应用主题。
    // 旧版 WebView 由 SystemBars 内缩时，状态栏/手势条区域露出窗口背景；新版 WebView 为 edge-to-edge 时，
    // 状态栏露出顶部栏背景。两种情况下按主题切换图标明暗都能正确显示；窗口背景则消除内缩时的色差。
    if (Capacitor.isNativePlatform()) {
      const dark = state.settings.theme === 'dark';
      SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {
        // 个别系统版本不支持时忽略
      });
      SystemChrome.setWindowBackground({
        color: IS_SP_EDITION ? (dark ? '#0F1728' : '#F4F2EC') : dark ? '#0C1612' : '#F3EEE3',
      }).catch(() => {
        // 旧版本或非 Android 环境忽略
      });
    }
  }, [state.settings.theme]);

  useEffect(() => {
    // 原生 App 的静态资源全部在包内，不走 PWA Service Worker；避免旧缓存和离线 SW 干扰升级
    // SP 特别版 Web 预览暂不注册标准 SW（避免标准版缓存壳覆盖 SP 构建；Android 包不依赖 SW）。
    if ('serviceWorker' in navigator && import.meta.env.PROD && !Capacitor.isNativePlatform() && !IS_SP_EDITION) {
      const timer = window.setTimeout(() => {
        navigator.serviceWorker.register('/sw.js').catch(() => {
          // PWA 安装是增强功能，失败不影响使用
        });
      }, 1500);
      return () => window.clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let disposed = false;
    let removeListener: (() => void) | undefined;
    CapApp.addListener('backButton', () => {
      // 有弹窗/抽屉时，返回键先当 Esc 用（只关最上层）
      if (document.querySelector('.modal-overlay') || document.querySelector('.drawer-overlay.open')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return;
      }
      const path = window.location.pathname;
      if (path !== '/' && window.history.length > 1) {
        window.history.back();
      } else {
        CapApp.exitApp();
      }
    }).then((listener) => {
      if (disposed) listener.remove();
      else removeListener = () => listener.remove();
    });
    return () => {
      disposed = true;
      removeListener?.();
    };
  }, []);

  if (bank.loading && bank.subjects.length === 0) {
    return <SplashScreen />;
  }
  if (bank.subjects.length === 0) {
    return <ErrorScreen message={bank.error} onRetry={bank.reload} />;
  }

  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<HomePage />} />
          <Route path="study" element={<StudyRoute />} />
          <Route path="browse" element={<BrowseRoute />} />
          <Route path="browse/:subjectId" element={<BrowseRoute />} />
          <Route path="program" element={<ProgramRoute />} />
          <Route path="program/:qid" element={<ProgramRoute />} />
          <Route path="test" element={<TestRoute />} />
          <Route path="exam" element={<ExamPage />} />
          <Route path="exam/run" element={<ExamRunPage />} />
          <Route path="exam/result/:examId" element={<ExamResultRoute />} />
          <Route path="wrong" element={<WrongBookPage />} />
          <Route path="stats" element={<StatsPage />} />
          <Route path="banks" element={<BanksPage />} />
          <Route path="pk" element={<PkPage />} />
          <Route path="logs" element={<LogsPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </>
  );
}
