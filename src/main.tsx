import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import App from './App';
import { BankProvider } from './bank';
import { AppStoreProvider } from './store';
import { ToastProvider } from './components/Toast';
import { ErrorBoundary } from './components/ErrorBoundary';
import { APP_NAME, APP_VERSION, IS_SP_EDITION } from './config';
import { initGlobalLogging, logger } from './lib/logger';
import './styles.css';

// SP 特别版在渲染前打上 data-edition，让 SP 主题样式在首屏即生效（标准版不受影响）。
if (IS_SP_EDITION) document.documentElement.dataset.edition = 'sp';

// 先装全局错误捕获，再记录启动；之后才渲染应用，确保启动阶段的异常也能进入系统日志。
initGlobalLogging();
logger.info('app', '应用启动', {
  version: APP_VERSION,
  edition: IS_SP_EDITION ? 'sp' : 'standard',
  name: APP_NAME,
  platform: Capacitor.isNativePlatform() ? 'android' : 'web',
  route: window.location.pathname,
});

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <ErrorBoundary>
        <ToastProvider>
          <AppStoreProvider>
            <BankProvider>
              <App />
            </BankProvider>
          </AppStoreProvider>
        </ToastProvider>
      </ErrorBoundary>
    </BrowserRouter>
  </React.StrictMode>,
);
