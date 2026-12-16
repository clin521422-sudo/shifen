import type { CapacitorConfig } from '@capacitor/cli';

// SP 特别版：同一 Android 工程用 sp 构建类型（包名 .sp、独立图标/启动图/名称），
// 这里按环境变量切换 webDir 与启动底色；标准版构建不设置该环境变量。
const sp = process.env.SP_EDITION === '1';
const config: CapacitorConfig = {
  appId: 'com.shifen.exam',
  appName: '拾分',
  webDir: sp ? 'dist-sp' : 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    backgroundColor: sp ? '#1E2B45' : '#13261f',
  },
  plugins: {
    // 只使用 CapacitorHttp 的方法直接发包，不 patch WebView 的全局 fetch（Web 端仍走本地 Node 代理）
    CapacitorHttp: {
      enabled: false,
    },
    // 现代 Android 强制 edge-to-edge：由 SystemBars 处理 insets，页面用 env(safe-area-inset-*) 自己留白
    SystemBars: {
      insetsHandling: 'native',
      style: 'DARK',
      hidden: false,
    },
    SplashScreen: {
      launchShowDuration: 700,
      launchAutoHide: true,
      launchFadeOutDuration: 200,
      backgroundColor: sp ? '#1E2B45' : '#13261f',
      androidSplashResourceName: 'splash',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
    },
  },
};

export default config;
