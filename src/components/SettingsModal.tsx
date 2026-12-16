import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import {
  CheckCircle2,
  CircleAlert,
  Download,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  LoaderCircle,
  Moon,
  RefreshCw,
  Sparkles,
  Sun,
  Target,
  Trash2,
  Upload,
} from 'lucide-react';
import { API_PRESETS, APP_NAME, APP_VERSION, IS_SP_EDITION } from '../config';
import { stateForExport, useApp } from '../store';
import { validateBackup } from '../lib/backup';
import type { AppState } from '../types';
import { AIError, isAIConfigured, testAIConnection } from '../lib/ai';
import { logger } from '../lib/logger';
import { clamp } from '../lib/utils';
import { Modal, ConfirmDialog } from './Modal';
import { useToast } from './Toast';
import { LanAccessSection } from './LanAccessSection';

interface Props {
  open: boolean;
  onClose: () => void;
}

function safeHostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host || 'invalid';
  } catch {
    return 'invalid';
  }
}

export function SettingsModal({ open, onClose }: Props) {
  const { state, dispatch } = useApp();
  const navigate = useNavigate();
  const settings = state.settings;
  const { toast } = useToast();

  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [model, setModel] = useState(settings.model);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pendingImport, setPendingImport] = useState<{ data: AppState; name: string } | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setApiKey(settings.apiKey);
      setBaseUrl(settings.baseUrl);
      setModel(settings.model);
      setTestResult(null);
      setShowKey(false);
    }
    // 仅在打开时同步，避免输入过程中被覆盖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const draftSettings = { ...settings, apiKey, baseUrl, model };
  const configured = isAIConfigured(draftSettings);
  const activePreset = API_PRESETS.find((p) => p.id !== 'custom' && p.baseUrl === baseUrl)?.id || 'custom';

  function updateAI(patch: { apiKey?: string; baseUrl?: string; model?: string }) {
    if (patch.apiKey !== undefined) setApiKey(patch.apiKey);
    if (patch.baseUrl !== undefined) setBaseUrl(patch.baseUrl);
    if (patch.model !== undefined) setModel(patch.model);
    dispatch({ type: 'UPDATE_SETTINGS', patch });
    setTestResult(null);
  }

  function choosePreset(id: string) {
    const preset = API_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    if (id === 'custom') {
      setTestResult(null);
      return;
    }
    setBaseUrl(preset.baseUrl);
    setModel(preset.model);
    dispatch({ type: 'UPDATE_SETTINGS', patch: { baseUrl: preset.baseUrl, model: preset.model } });
    setTestResult(null);
  }

  async function handleTest() {
    if (!apiKey.trim()) {
      toast('请先填写 API Key', 'error');
      return;
    }
    if (!baseUrl.trim()) {
      toast('请先填写 API 地址', 'error');
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const reply = await testAIConnection(draftSettings);
      setTestResult({ ok: true, message: /连接成功/.test(reply) ? '连接成功' : `连接成功${reply ? `：${reply.slice(0, 30)}` : ''}` });
      logger.info('ai', 'AI 连接测试成功', {
        model: draftSettings.model,
        endpoint: safeHostOf(draftSettings.baseUrl),
        transport: Capacitor.isNativePlatform() ? 'native' : 'local-proxy',
      });
    } catch (e) {
      const message = e instanceof AIError ? e.message : e instanceof Error ? e.message : '连接失败，请检查配置';
      setTestResult({ ok: false, message });
      logger.warn('ai', 'AI 连接测试失败', {
        model: draftSettings.model,
        endpoint: safeHostOf(draftSettings.baseUrl),
        error: message,
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleExport() {
    const data = stateForExport(state);
    const json = JSON.stringify(data, null, 2);
    const d = new Date();
    const date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

    // Android/iOS 的 WebView 不支持 blob 下载：优先保存到系统「文档」目录；
    // 若系统不允许写公共目录（较旧 Android 需要存储权限），退回缓存文件 + 系统分享面板。
    if (Capacitor.isNativePlatform()) {
      try {
        const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
        const filename = `shifen-backup-${date}.json`;
        try {
          await Filesystem.writeFile({
            path: filename,
            data: json,
            directory: Directory.Documents,
            encoding: Encoding.UTF8,
          });
          toast(`备份已保存到系统「文档」：${filename}（不含 API Key）`);
          logger.info('backup', '学习数据已导出到系统文档', {
            filename,
            bytes: json.length,
            customBanks: state.customBanks.length,
            exams: state.exams.length,
          });
          return;
        } catch {
          // 公共文档目录不可写，退回系统分享面板
        }
        const { Share } = await import('@capacitor/share');
        const written = await Filesystem.writeFile({
          path: filename,
          data: json,
          directory: Directory.Cache,
          encoding: Encoding.UTF8,
        });
        toast('备份已生成，请在系统分享面板中保存文件（不含 API Key）');
        logger.info('backup', '学习数据已生成到缓存并打开系统分享', {
          filename,
          bytes: json.length,
          customBanks: state.customBanks.length,
        });
        await Share.share({
          title: '拾分 · 学习数据备份',
          text: `拾分学习数据备份（${date}），不含 API Key。`,
          url: written.uri,
          dialogTitle: '保存或分享备份文件',
        }).catch(() => {
          // 用户取消分享时静默；可再次点导出
        });
      } catch (err) {
        toast('导出备份失败，请重试', 'error');
        logger.error('backup', '导出学习数据失败', { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `拾分-学习数据-${date}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('学习数据已导出（不含 API Key）');
    logger.info('backup', '学习数据已导出为下载文件', {
      bytes: json.length,
      customBanks: state.customBanks.length,
      exams: state.exams.length,
    });
  }

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const validation = validateBackup(parsed);
      if (!validation.ok) throw new Error(validation.error);
      setPendingImport({ data: validation.state, name: file.name });
      logger.info('backup', '备份文件校验通过，等待确认', {
        file: file.name,
        bytes: file.size,
        exams: validation.state.exams.length,
        customBanks: Array.isArray(validation.state.customBanks) ? validation.state.customBanks.length : 0,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : '无法读取文件';
      toast(`导入失败：${message}`, 'error');
      logger.warn('backup', '备份文件导入校验失败', { file: file.name, error: message });
    }
  }

  function applyImport() {
    if (!pendingImport) return;
    dispatch({ type: 'IMPORT_STATE', state: pendingImport.data });
    logger.info('backup', '学习数据已导入', {
      file: pendingImport.name,
      exams: pendingImport.data.exams.length,
      customBanks: pendingImport.data.customBanks?.length ?? 0,
    });
    setPendingImport(null);
    onClose();
    toast('学习数据已导入');
  }

  function handleReset() {
    dispatch({ type: 'RESET_LEARNING' });
    setConfirmReset(false);
    toast('学习数据已清空，AI 配置保留');
    logger.info('backup', '学习数据已清空（保留 AI 配置、题库导入与系统日志）');
  }

  function openLogs() {
    onClose();
    navigate('/logs');
  }

  const goal = clamp(Number(settings.dailyGoal) || 20, 1, 300);

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="lg"
        eyebrow="偏好与数据"
        title="设置"
        footer={
          <div className="modal-actions">
            <span className="settings-foot-note">设置会自动保存在本机浏览器</span>
            <button type="button" className="btn btn-primary" onClick={onClose}>
              完成
            </button>
          </div>
        }
      >
        <div className="settings">
          {/* AI 助教 */}
          <section className="settings-section">
            <div className="settings-section-head">
              <div className="settings-section-title">
                <span className="settings-icon ai">
                  <Sparkles size={17} />
                </span>
                <div>
                  <h3>AI 助教 · 使用自己的 API</h3>
                  <p>用于程序题 / 简答题判分与 AI 讲题。填写你自己的 API Key、地址与模型，支持任意 OpenAI 兼容接口。</p>
                </div>
              </div>
              <span className={`status-pill ${configured ? 'ok' : 'idle'}`}>
                <i />
                {configured ? '已配置' : '未配置'}
              </span>
            </div>

            <div className="preset-row" role="group" aria-label="服务商预设">
              {API_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`preset-chip ${activePreset === p.id ? 'active' : ''}`}
                  onClick={() => choosePreset(p.id)}
                  aria-pressed={activePreset === p.id}
                >
                  {p.name}
                </button>
              ))}
            </div>

            <div className="form-grid">
              <label className="form-field form-span-2">
                <span className="form-label">
                  <KeyRound size={14} />
                  API Key
                </span>
                <div className="input-with-action">
                  <input
                    className="text-input"
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => updateAI({ apiKey: e.target.value })}
                    placeholder="sk-..."
                    autoComplete="off"
                    spellCheck={false}
                    data-testid="ai-key-input"
                  />
                  <button
                    type="button"
                    className="input-action"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                  >
                    {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <span className="form-hint">
                  {Capacitor.isNativePlatform()
                    ? 'Key 只保存在本机应用（localStorage），不会上传到本应用之外；Android 版由应用直接请求所选服务商。'
                    : 'Key 只保存在本机浏览器（localStorage），不会上传到本应用之外；请求经本机服务转发给所选服务商。'}
                </span>
              </label>

              <label className="form-field">
                <span className="form-label">API 地址</span>
                <input
                  className="text-input"
                  type="url"
                  value={baseUrl}
                  onChange={(e) => updateAI({ baseUrl: e.target.value })}
                  placeholder="https://api.deepseek.com/v1"
                  spellCheck={false}
                  data-testid="ai-base-input"
                />
                <span className="form-hint">填写到 /v1 或完整的 /chat/completions 地址均可。</span>
              </label>

              <label className="form-field">
                <span className="form-label">模型名称</span>
                <input
                  className="text-input"
                  type="text"
                  value={model}
                  onChange={(e) => updateAI({ model: e.target.value })}
                  placeholder="deepseek-chat"
                  spellCheck={false}
                  data-testid="ai-model-input"
                />
                <span className="form-hint">例如 deepseek-chat、gpt-4o-mini、qwen-plus。</span>
              </label>
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-title">程序题 / 简答题自动 AI 判题</div>
                <div className="settings-row-desc">开启后，本地无法判定的程序题与简答题会自动交给 AI；关闭后仍可手动点击“AI 判题”。</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.aiAutoGrade}
                aria-label="自动 AI 判题"
                className={`switch ${settings.aiAutoGrade ? 'on' : ''}`}
                onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { aiAutoGrade: !settings.aiAutoGrade } })}
              >
                <span />
              </button>
            </div>

            <div className="ai-test-row">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleTest}
                disabled={testing}
                data-testid="ai-test-btn"
              >
                {testing ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
                {testing ? '正在测试…' : '测试连接'}
              </button>
              {testResult && (
                <span className={`test-result ${testResult.ok ? 'ok' : 'fail'}`}>
                  {testResult.ok ? <CheckCircle2 size={15} /> : <CircleAlert size={15} />}
                  {testResult.message}
                </span>
              )}
              {!testResult && !testing && (
                <span className="form-hint inline">点一下测试，确认地址、Key 与模型可用。</span>
              )}
            </div>
          </section>

          {/* 学习偏好 */}
          <section className="settings-section">
            <div className="settings-section-head">
              <div className="settings-section-title">
                <span className="settings-icon goal">
                  <Target size={17} />
                </span>
                <div>
                  <h3>学习偏好</h3>
                  <p>设定每天的小目标，让坚持更容易。</p>
                </div>
              </div>
            </div>
            <div className="pref-grid">
              <div className="pref-card">
                <div className="pref-label">每日学习目标</div>
                <div className="goal-stepper">
                  <button
                    type="button"
                    className="step-btn"
                    onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { dailyGoal: clamp(goal - 5, 5, 300) } })}
                    aria-label="减少目标"
                  >
                    −
                  </button>
                  <div className="goal-value">
                    <strong>{goal}</strong>
                    <span>题 / 天</span>
                  </div>
                  <button
                    type="button"
                    className="step-btn"
                    onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { dailyGoal: clamp(goal + 5, 5, 300) } })}
                    aria-label="增加目标"
                  >
                    +
                  </button>
                </div>
                <div className="form-hint">背记 1 张卡片或完成 1 道题都计入今日进度。</div>
              </div>
              <div className="pref-card">
                <div className="pref-label">界面主题</div>
                <div className="theme-switch" role="group" aria-label="主题">
                  <button
                    type="button"
                    aria-pressed={settings.theme === 'light'}
                    className={`theme-option ${settings.theme === 'light' ? 'active' : ''}`}
                    onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { theme: 'light' } })}
                  >
                    <Sun size={16} />
                    {IS_SP_EDITION ? '浅色 · 奶油' : '浅色 · 纸感'}
                  </button>
                  <button
                    type="button"
                    aria-pressed={settings.theme === 'dark'}
                    className={`theme-option ${settings.theme === 'dark' ? 'active' : ''}`}
                    onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { theme: 'dark' } })}
                  >
                    <Moon size={16} />
                    {IS_SP_EDITION ? '深色 · 星夜' : '深色 · 夜读'}
                  </button>
                </div>
                <div className="form-hint">{IS_SP_EDITION ? 'SP 版的奶油晨光 / 星夜蓝两套主题，切换会立即生效。' : '夜间复习更护眼，切换会立即生效。'}</div>
              </div>
            </div>
            <div className="settings-row">
              <div>
                <div className="settings-row-title">选项随机顺序（自己练习时）</div>
                <div className="settings-row-desc">
                  背记、即时测试、模拟考试、错题与答案解析里，打乱选项的展示顺序；A/B/C/D 字母与解析保持对应，PK 暂不受影响。
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.randomizeOptions}
                aria-label="选项随机顺序"
                data-testid="randomize-options-switch"
                className={`switch ${settings.randomizeOptions ? 'on' : ''}`}
                onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { randomizeOptions: !settings.randomizeOptions } })}
              >
                <span />
              </button>
            </div>
            <div className="settings-row">
              <div>
                <div className="settings-row-title">单选/判断题点选后自动下一题</div>
                <div className="settings-row-desc">
                  即时测试/模拟考试中，点选单选或判断题就记录答案并自动进入下一题；最后一道不自动跳。即时测试会短暂显示对错，多选题仍需点提交。
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.autoNextChoice}
                aria-label="单选判断题自动下一题"
                data-testid="auto-next-switch"
                className={`switch ${settings.autoNextChoice ? 'on' : ''}`}
                onClick={() => dispatch({ type: 'UPDATE_SETTINGS', patch: { autoNextChoice: !settings.autoNextChoice } })}
              >
                <span />
              </button>
            </div>
          </section>

          <LanAccessSection />

          {/* 数据 */}
          <section className="settings-section">
            <div className="settings-section-head">
              <div className="settings-section-title">
                <span className="settings-icon data">
                  <Download size={17} />
                </span>
                <div>
                  <h3>学习数据</h3>
                  <p>进度、错题、考试记录都保存在本机。建议定期导出备份。</p>
                </div>
              </div>
            </div>
            <div className="data-actions">
              <button type="button" className="data-action" onClick={handleExport}>
                <span className="data-action-icon">
                  <Download size={18} />
                </span>
                <span>
                  <strong>导出备份</strong>
                  <small>下载 JSON 文件，不包含 API Key</small>
                </span>
              </button>
              <button type="button" className="data-action" onClick={() => importRef.current?.click()}>
                <span className="data-action-icon">
                  <Upload size={18} />
                </span>
                <span>
                  <strong>导入备份</strong>
                  <small>从之前导出的 JSON 恢复进度与错题</small>
                </span>
              </button>
              <button type="button" className="data-action danger" onClick={() => setConfirmReset(true)}>
                <span className="data-action-icon">
                  <Trash2 size={18} />
                </span>
                <span>
                  <strong>清空学习数据</strong>
                  <small>清除进度、错题、考试记录；保留 AI 配置</small>
                </span>
              </button>
            </div>
            <input
              ref={importRef}
              type="file"
              accept="application/json,.json"
              className="visually-hidden"
              onChange={handleImportFile}
              aria-label="选择备份文件"
            />
          </section>

          {/* 系统与关于 */}
          <section className="settings-section">
            <div className="settings-section-head">
              <div className="settings-section-title">
                <span className="settings-icon data">
                  <FileText size={17} />
                </span>
                <div>
                  <h3>系统与关于</h3>
                  <p>查看应用版本与运行日志，方便排查问题或反馈。</p>
                </div>
              </div>
            </div>
            <div className="data-actions">
              <button type="button" className="data-action" onClick={openLogs} data-testid="open-logs">
                <span className="data-action-icon">
                  <FileText size={18} />
                </span>
                <span>
                  <strong>系统日志</strong>
                  <small>启动、页面、AI、题库导入、备份、PK、存储与全局错误；仅本机、可筛选/复制/导出</small>
                </span>
              </button>
            </div>
            <p className="settings-version">
              {APP_NAME} v{APP_VERSION} · 更新日志见项目根目录 <code>CHANGELOG.md</code> · 日志只保存在本机，不随学习备份导出
            </p>
          </section>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmReset}
        title="清空全部学习数据？"
        description={
          <p>
            这会清除你的背记进度、错题本、考试记录、统计数据与历史记录，<strong>无法撤销</strong>。题库和 AI 配置不会受影响。
          </p>
        }
        confirmLabel="确认清空"
        danger
        onCancel={() => setConfirmReset(false)}
        onConfirm={handleReset}
      />
      <ConfirmDialog
        open={!!pendingImport}
        title="导入这份备份？"
        description={
          <p>
            将用 <strong>{pendingImport?.name}</strong> 替换当前的学习进度、错题本、考试记录与设置（API Key 会保留）。此操作无法撤销。
          </p>
        }
        confirmLabel="导入并替换"
        onCancel={() => setPendingImport(null)}
        onConfirm={applyImport}
      />
    </>
  );
}
