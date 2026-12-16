# Android 签名材料说明

本目录**不包含任何正式签名密钥或密码**。`.gitignore` 会忽略 `android/keystore/` 下的所有文件，仅放行本 `README.md`（以及可选的 `.gitkeep`）。

## 构建脚本的约定

`scripts/build-android.ps1` 与 `scripts/build-android-sp.ps1` 的发布签名默认读取：

- `android/keystore/shifen-release.keystore`（key alias 固定为 `shifen`）；
- `android/keystore/keystore-password.txt`（单行明文，脚本同时用作 keystore 密码与 key 密码）。

这两个文件由使用者自备，不随仓库提供。仓库维护者的正式发布密钥不会也不应提交到这里。

## 只构建调试包（不需要签名密钥）

标准版脚本提供 `-DebugOnly`，只构建 Debug APK 并跳过 Release 构建与签名：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-android.ps1 -DebugOnly
```

SP 版构建脚本目前没有 `-DebugOnly` 分支，会执行发布签名，因此需要自备下面的签名文件。

## 自备签名密钥（测试 / 个人分发）

请先确认本机已安装 JDK 21（`keytool` 在 JDK 的 `bin` 目录中）：

```powershell
keytool -genkeypair -v `
  -keystore android\keystore\shifen-release.keystore `
  -alias shifen -keyalg RSA -keysize 2048 -validity 10000
```

- 按提示设置密码；建议 keystore 密码与 key 密码使用同一密码（脚本会用同一个密码）。
- 生成后，把该密码单独写成单行文本 `android\keystore\keystore-password.txt`。
- 也可以按需修改两个构建脚本中的 keystore 路径、别名或密码读取方式，使其适配你的签名流程。
- 正式发布建议使用离线保管的专用密钥，并把密码放入密码管理器或 CI Secrets；不要使用日常账号密码。

## 重要注意事项

- **不要把 keystore、密码文件、`*.jks`、`*.p12` 等提交到仓库**，也不要以 `git add -f` 强制加入，或贴到 Issue / PR / 聊天截图中。`.gitignore` 已做多重排除；提交前请用 `git ls-files` 核对。
- 使用自己的密钥签名后，APK 的签名与其他人构建的包不同：**不能覆盖安装他人签名的旧版本**；需先卸载旧版（会清除应用内学习数据，请先在应用内导出备份）。
- 标准版与 SP 版使用同一密钥时可在同一设备上并存（包名不同）；更换密钥后同样需要卸载重装。
- 本仓库不提供正式发布密钥与预构建 APK；如误将真实密钥提交并推送到公开仓库，应立即视为泄露并更换新密钥，不要只删除文件。
