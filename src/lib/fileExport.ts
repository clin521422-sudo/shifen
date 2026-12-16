import { Capacitor } from '@capacitor/core';

export type FileExportTarget = 'documents' | 'share' | 'download';

export interface TextFileExportOptions {
  /** 文件名（不含目录）；安卓保存到系统「文档」时使用 */
  filename: string;
  content: string;
  /** Web 下载时的文件名（不传则用 filename） */
  webFilename?: string;
  mime?: string;
  shareTitle?: string;
  shareText?: string;
  dialogTitle?: string;
}

export interface TextFileExportResult {
  ok: boolean;
  target?: FileExportTarget;
  error?: string;
}

/**
 * 导出一个文本文件：
 * - Web：触发浏览器下载；
 * - Android/iOS：优先写入系统「文档」目录，失败则写缓存并调系统分享面板（WebView 不支持 blob 下载）。
 * 调用方负责 toast 与日志；本函数不抛异常。
 */
export async function exportTextFile(options: TextFileExportOptions): Promise<TextFileExportResult> {
  const { filename, content, mime = 'text/plain;charset=utf-8' } = options;
  if (Capacitor.isNativePlatform()) {
    try {
      const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
      try {
        await Filesystem.writeFile({
          path: filename,
          data: content,
          directory: Directory.Documents,
          encoding: Encoding.UTF8,
        });
        return { ok: true, target: 'documents' };
      } catch {
        // 公共文档目录不可写（较旧 Android / 权限限制），退回系统分享面板
      }
      try {
        const { Share } = await import('@capacitor/share');
        const written = await Filesystem.writeFile({
          path: filename,
          data: content,
          directory: Directory.Cache,
          encoding: Encoding.UTF8,
        });
        await Share.share({
          title: options.shareTitle || '拾分 · 导出文件',
          text: options.shareText || '',
          url: written.uri,
          dialogTitle: options.dialogTitle || '保存或分享文件',
        }).catch(() => {
          // 用户取消分享时静默
        });
        return { ok: true, target: 'share' };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : '无法写入或分享文件' };
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : '原生文件导出不可用' };
    }
  }
  try {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = options.webFilename || filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ok: true, target: 'download' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '浏览器下载失败' };
  }
}
