import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  ChevronRight,
  Code2,
  Eye,
  FileText,
  Flame,
  Home,
  LibraryBig,
  ListChecks,
  Menu,
  Moon,
  NotebookPen,
  Settings,
  Sparkles,
  Sun,
  Swords,
  Timer,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useApp, todayStudyCount, wrongActiveCount } from '../store';
import { APP_NAME, IS_SP_EDITION } from '../config';
import { useUI, UIProvider } from '../ui';
import { isAIConfigured } from '../lib/ai';
import { logger } from '../lib/logger';
import { todayLabel } from '../lib/utils';
import { SettingsModal } from './SettingsModal';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

const STUDY_NAV: NavItem[] = [
  { to: '/', label: '首页', icon: Home, end: true },
  { to: '/study', label: '背记', icon: BookOpen },
  { to: '/browse', label: '全部题目', icon: Eye },
  { to: '/program', label: '程序题', icon: Code2 },
  { to: '/test', label: '即时测试', icon: ListChecks },
  { to: '/banks', label: '题库导入', icon: LibraryBig },
];

const EXAM_NAV: NavItem[] = [
  { to: '/exam', label: '模拟考试', icon: Timer },
  { to: '/wrong', label: '错题本', icon: NotebookPen },
  { to: '/pk', label: '局域网 PK', icon: Swords },
  { to: '/stats', label: '学习统计', icon: BarChart3 },
  { to: '/logs', label: '系统日志', icon: FileText },
];

const MOBILE_NAV: NavItem[] = [
  { to: '/', label: '首页', icon: Home, end: true },
  { to: '/study', label: '背记', icon: BookOpen },
  { to: '/test', label: '测试', icon: ListChecks },
  { to: '/exam', label: '模拟', icon: Timer },
  { to: '/wrong', label: '错题', icon: NotebookPen },
];

const PAGE_TITLES: { prefix: string; label: string }[] = [
  { prefix: '/program', label: '程序题' },
  { prefix: '/study', label: '背记' },
  { prefix: '/browse', label: '全部题目' },
  { prefix: '/test', label: '即时测试' },
  { prefix: '/exam', label: '模拟考试' },
  { prefix: '/wrong', label: '错题本' },
  { prefix: '/stats', label: '学习统计' },
  { prefix: '/banks', label: '题库导入' },
  { prefix: '/pk', label: '局域网 PK' },
  { prefix: '/logs', label: '系统日志' },
  { prefix: '/', label: '首页' },
];

// SP 特别版：顶栏右侧的“学习搭子”，按页面换一只角色；仅 SP 构建渲染。
const SP_BUDDIES: { prefix: string; src: string }[] = [
  { prefix: '/program', src: '/sp/art/snap.png' },
  { prefix: '/study', src: '/sp/art/think.png' },
  { prefix: '/browse', src: '/sp/art/look.png' },
  { prefix: '/test', src: '/sp/art/look.png' },
  { prefix: '/exam', src: '/sp/art/arms.png' },
  { prefix: '/wrong', src: '/sp/art/hearts.png' },
  { prefix: '/stats', src: '/sp/art/cheer.png' },
  { prefix: '/banks', src: '/sp/art/fishhug.png' },
  { prefix: '/pk', src: '/sp/art/wave.png' },
  { prefix: '/logs', src: '/sp/art/boba.png' },
  { prefix: '/', src: '/sp/art/rest.png' },
];

function spBuddyFor(pathname: string): string {
  const hit = SP_BUDDIES.find((item) =>
    item.prefix === '/' ? pathname === '/' : pathname === item.prefix || pathname.startsWith(item.prefix + '/'),
  );
  return hit?.src || '/sp/art/avatar.png';
}

function isPathActive(pathname: string, to: string, end?: boolean): boolean {
  if (end) return pathname === to;
  if (to === '/') return pathname === '/';
  return pathname === to || pathname.startsWith(to + '/');
}

function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/" className={`brand ${compact ? 'brand-compact' : ''}`} aria-label={`${APP_NAME}首页`}>
      {IS_SP_EDITION ? (
        <span className="brand-seal sp-brand-seal" aria-hidden="true">
          <img src="/sp/art/avatar.png" alt="" />
        </span>
      ) : (
        <span className="brand-seal" aria-hidden="true">
          拾
        </span>
      )}
      {!compact && (
        <span className="brand-text">
          <span className="brand-name">
            {IS_SP_EDITION ? (
              <>
                拾分 <em className="sp-brand-badge">SP</em>
              </>
            ) : (
              '拾分'
            )}
          </span>
          <span className="brand-tag">{IS_SP_EDITION ? 'SP 特别版 · 把不会的，变成会的。' : '把不会的，变成会的。'}</span>
        </span>
      )}
    </Link>
  );
}

function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state } = useApp();
  const { openSettings } = useUI();
  const { pathname } = useLocation();
  const now = Date.now();

  const asideRef = useRef<HTMLElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  // 抽屉打开时：焦点移入抽屉、Tab 留在抽屉内、Esc 关闭；关闭时把焦点还给触发按钮。
  // 关闭状态下由 CSS visibility 将侧栏移出 Tab 焦点顺序。
  useEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      const target = asideRef.current?.querySelector<HTMLElement>('.sidebar-close') || asideRef.current?.querySelector<HTMLElement>('a,button');
      target?.focus();
    }, 80);

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && asideRef.current) {
        const nodes = Array.from(
          asideRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'),
        ).filter((el) => el.offsetParent !== null);
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || !asideRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      previousFocus.current?.focus?.();
    };
  }, [open, onClose]);
  const today = todayStudyCount(state.daily, now);
  const goal = Math.max(1, state.settings.dailyGoal);
  const pct = Math.min(1, today / goal);
  const wrongCount = wrongActiveCount(state.wrong);
  const aiOn = isAIConfigured(state.settings);

  function handleNav() {
    onClose();
  }

  return (
    <>
      <button
        type="button"
        className={`drawer-overlay ${open ? 'open' : ''}`}
        onClick={onClose}
        aria-label="关闭导航"
        tabIndex={open ? 0 : -1}
      />
      <aside ref={asideRef} id="app-sidebar" className={`sidebar ${open ? 'open' : ''}`} aria-label="主导航">
        <div className="sidebar-top">
          <BrandMark />
          <button type="button" className="icon-btn sidebar-close" onClick={onClose} aria-label="关闭导航">
            <X size={18} />
          </button>
        </div>

        <nav className="sidebar-nav">
          <div className="nav-label">学习</div>
          {STUDY_NAV.map((item) => {
            const Icon = item.icon;
            const active = isPathActive(pathname, item.to, item.end);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`nav-item ${active ? 'active' : ''}`}
                onClick={handleNav}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={18} strokeWidth={active ? 2.3 : 1.9} />
                <span>{item.label}</span>
                {item.to === '/program' && <span className="nav-note">三模式</span>}
              </Link>
            );
          })}
          <div className="nav-label nav-label-gap">备考</div>
          {EXAM_NAV.map((item) => {
            const Icon = item.icon;
            const active = isPathActive(pathname, item.to, item.end);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`nav-item ${active ? 'active' : ''}`}
                onClick={handleNav}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={18} strokeWidth={active ? 2.3 : 1.9} />
                <span>{item.label}</span>
                {item.to === '/wrong' && wrongCount > 0 && <span className="nav-badge">{wrongCount}</span>}
              </Link>
            );
          })}
        </nav>

        <div className="sidebar-bottom">
          <div className="side-progress-card">
            <div className="side-progress-head">
              <span className="side-progress-title">
                <Flame size={15} />
                连续学习 <strong>{state.streak.current}</strong> 天
              </span>
              <span className="side-progress-count">
                {today}/{goal}
              </span>
            </div>
            <div className="side-progress-bar">
              <span style={{ width: `${pct * 100}%` }} />
            </div>
            <div className="side-progress-desc">今日已学 {today} 题 / 张</div>
            <button type="button" className="side-ai" onClick={openSettings}>
              <span className={`side-ai-dot ${aiOn ? 'on' : ''}`} />
              <Sparkles size={15} />
              <span>{aiOn ? 'AI 助教已就绪' : '配置 AI 助教'}</span>
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}

function TopBar({ drawerOpen, onOpenMenu, onOpenSettings }: { drawerOpen: boolean; onOpenMenu: () => void; onOpenSettings: () => void }) {
  const { state, dispatch } = useApp();
  const { pathname } = useLocation();
  const aiOn = isAIConfigured(state.settings);
  const title = useMemo(() => {
    const exact = PAGE_TITLES.find((p) => (p.prefix === '/' ? pathname === '/' : pathname === p.prefix || pathname.startsWith(p.prefix + '/')));
    return exact?.label || '学习空间';
  }, [pathname]);

  function toggleTheme() {
    dispatch({ type: 'UPDATE_SETTINGS', patch: { theme: state.settings.theme === 'dark' ? 'light' : 'dark' } });
  }

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="icon-btn topbar-menu"
          onClick={onOpenMenu}
          aria-label={drawerOpen ? '关闭导航' : '打开导航'}
          aria-expanded={drawerOpen}
          aria-controls="app-sidebar"
        >
          <Menu size={20} />
        </button>
        <div className="topbar-brand-mobile">
          <BrandMark compact />
        </div>
        <div className="topbar-title-wrap">
          <span className="topbar-title">{title}</span>
          <span className="topbar-date">
            <CalendarDays size={13} />
            {todayLabel()}
          </span>
        </div>
      </div>
      <div className="topbar-right">
        {IS_SP_EDITION && <img className="sp-topbar-buddy" src={spBuddyFor(pathname)} alt="" aria-hidden="true" />}
        <button
          type="button"
          className={`ai-pill ${aiOn ? 'on' : ''}`}
          onClick={onOpenSettings}
          title={aiOn ? 'AI 助教已就绪 · 点击修改配置' : '配置 AI 助教'}
        >
          <span className="ai-pill-dot" />
          <Sparkles size={14} />
          <span className="ai-pill-text">{aiOn ? 'AI 助教已就绪' : '配置 AI 助教'}</span>
        </button>
        <button type="button" className="icon-btn" onClick={toggleTheme} aria-label={state.settings.theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'} title="切换主题">
          {state.settings.theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <button type="button" className="icon-btn" onClick={onOpenSettings} aria-label="打开设置" title="设置">
          <Settings size={18} />
        </button>
      </div>
    </header>
  );
}

function MobileBottomNav() {
  const { state } = useApp();
  const { pathname } = useLocation();
  const wrongCount = wrongActiveCount(state.wrong);
  return (
    <nav className="mobile-bottom-nav" aria-label="快捷导航">
      {MOBILE_NAV.map((item) => {
        const Icon = item.icon;
        const active = isPathActive(pathname, item.to, item.end);
        return (
          <Link key={item.to} to={item.to} className={`mobile-nav-item ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
            <span className="mobile-nav-icon">
              <Icon size={20} strokeWidth={active ? 2.4 : 1.9} />
              {item.to === '/wrong' && wrongCount > 0 && <i className="mobile-nav-badge">{wrongCount > 99 ? '99+' : wrongCount}</i>}
            </span>
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

function ShellInner() {
  const { pathname } = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // 页面切换写入系统日志（debug 级别；可在系统日志页筛选/搜索）
  useEffect(() => {
    logger.debug('route', '页面切换', { path: pathname });
  }, [pathname]);
  const openSettings = useCallback(() => {
    setDrawerOpen(false);
    setSettingsOpen(true);
  }, []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const openDrawer = useCallback(() => setDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  return (
    <UIProvider openSettings={openSettings}>
      <div className="app-shell">
        <Sidebar open={drawerOpen} onClose={closeDrawer} />
        <div className="app-main">
          <TopBar drawerOpen={drawerOpen} onOpenMenu={openDrawer} onOpenSettings={openSettings} />
          <main className="app-content">
            <Outlet />
          </main>
        </div>
        <MobileBottomNav />
        <SettingsModal open={settingsOpen} onClose={closeSettings} />
      </div>
    </UIProvider>
  );
}

export function AppShell() {
  return <ShellInner />;
}
