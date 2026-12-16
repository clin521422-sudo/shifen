// 标准版构建后移除只属于 SP 特别版的 /sp 素材目录，避免标准 APK 无谓变大。
// SP 构建（npm run build:sp）不会调用本脚本，dist-sp 中仍保留完整素材。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'dist', 'sp');
fs.rmSync(target, { recursive: true, force: true });
console.log('标准版构建：已移除 dist/sp（SP 专用素材）；SP 素材仍在 public/sp 与 dist-sp。');
