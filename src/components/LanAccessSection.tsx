import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, LoaderCircle, RefreshCw, Smartphone, Wifi } from 'lucide-react';
import { useToast } from './Toast';

interface LanAddress {
  name: string;
  address: string;
}

interface LanInfo {
  ok: boolean;
  app: string;
  edition: string;
  enabled: boolean;
  host: string;
  port: number;
  addresses: LanAddress[];
  urls: string[];
}

export function LanAccessSection() {
  const { toast } = useToast();
  const [info, setInfo] = useState<LanInfo | null>(null);
  const [selected, setSelected] = useState('');
  const [qr, setQr] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/lan-info', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as LanInfo;
      setInfo(data);
      setSelected((prev) => (data.urls.includes(prev) ? prev : data.urls[0] ?? ''));
    } catch {
      setError('读取局域网地址失败。请确认当前页面由拾分本地服务打开。');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!selected) {
      setQr('');
      return;
    }
    let alive = true;
    QRCode.toDataURL(selected, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#17313d', light: '#ffffff' },
    })
      .then((url) => {
        if (alive) setQr(url);
      })
      .catch(() => {
        if (alive) setQr('');
      });
    return () => {
      alive = false;
    };
  }, [selected]);

  const addresses = useMemo(() => {
    if (!info) return [];
    return info.addresses.map((entry) => ({ ...entry, url: `http://${entry.address}:${info.port}` }));
  }, [info]);

  async function copyUrl() {
    if (!selected) return;
    try {
      await navigator.clipboard.writeText(selected);
      toast('局域网地址已复制');
    } catch {
      toast('复制失败，请手动选择地址', 'error');
    }
  }

  const enabled = !!info?.enabled;
  const hasAddresses = addresses.length > 0;

  return (
    <section className="settings-section">
      <div className="settings-section-head">
        <div className="settings-section-title">
          <span className="settings-icon lan">
            <Wifi size={17} />
          </span>
          <div>
            <h3>局域网访问（iPad / 手机）</h3>
            <p>同一 Wi-Fi 下，用 iPad 或手机的 Safari 直接打开拾分，不需要装 App。</p>
          </div>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => void load()}
          title="刷新局域网地址"
          aria-label="刷新局域网地址"
        >
          <RefreshCw size={15} className={loading ? 'spin' : ''} />
        </button>
      </div>

      {error ? (
        <div className="lan-alert">{error}</div>
      ) : loading && !info ? (
        <div className="lan-loading">
          <LoaderCircle size={16} className="spin" />
          <span>正在读取局域网地址…</span>
        </div>
      ) : !enabled ? (
        <div className="lan-off">
          <strong>当前服务只允许本机访问。</strong>
          <p>
            命令行运行时请使用 <code>npm run serve:lan</code> 或 <code>npm run serve:sp:lan</code>（也可以加{' '}
            <code>--lan</code>）；Windows 桌面版默认开启局域网访问。重新打开后再点右上角刷新。
          </p>
        </div>
      ) : !hasAddresses ? (
        <div className="lan-off">
          <strong>没有检测到可用的局域网 IPv4 地址。</strong>
          <p>请确认电脑已连接 Wi-Fi 或手机热点，然后点右上角刷新。</p>
        </div>
      ) : (
        <>
          <div className="lan-access">
            <div className="lan-qr-wrap">
              {qr ? (
                <img src={qr} alt="局域网访问二维码" />
              ) : (
                <div className="lan-qr-placeholder">
                  <LoaderCircle size={20} className="spin" />
                </div>
              )}
              {selected && <code className="lan-url">{selected}</code>}
            </div>
            <div className="lan-side">
              <div className="lan-side-label">选择电脑的局域网地址</div>
              <div className="lan-addresses">
                {addresses.map((entry) => (
                  <button
                    key={entry.url}
                    type="button"
                    className={`lan-address ${selected === entry.url ? 'active' : ''}`}
                    onClick={() => setSelected(entry.url)}
                    aria-pressed={selected === entry.url}
                  >
                    <strong>{entry.address}</strong>
                    <span>{entry.name}</span>
                  </button>
                ))}
              </div>
              <div className="lan-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copyUrl()}>
                  <Copy size={14} />
                  复制地址
                </button>
              </div>
              <p className="lan-hint">
                优先选 <strong>192.168.x.x</strong>。10.x / 172.x 可能是校园网或虚拟网卡，iPad 跨设备时可能访问不到；如果
                iPad 打不开，请让电脑和 iPad 连同一个家里 Wi-Fi / 手机热点，并允许 Windows 防火墙的“专用网络”。
              </p>
            </div>
          </div>
          <div className="lan-note">
            <Smartphone size={14} />
            <span>
              iPad 用 Safari 打开上方地址后，可以「分享 → 添加到主屏幕」当应用用（局域网 HTTP 下离线缓存不可用）。学习数据保存在
              iPad 自己的浏览器里，与电脑版、安卓版、浏览器版互不共享；迁移用备份导出/导入。当前电脑作为主机，手机暂未开放“作为网页主机”。
            </span>
          </div>
        </>
      )}
    </section>
  );
}
