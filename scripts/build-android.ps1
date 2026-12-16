# 拾分 · Android APK 一键构建脚本（Windows / PowerShell）
#
# 用法（在仓库根目录）：
#   powershell -ExecutionPolicy Bypass -File .\scripts\build-android.ps1
#   powershell -ExecutionPolicy Bypass -File .\scripts\build-android.ps1 -DebugOnly
#
# 说明：
#   - 需要 JDK 21、Android SDK（platform 37.0 / build-tools 37.0.0）与 Node 24+；
#   - 本机 SDK 路径默认取 $env:ANDROID_HOME，其次 %LOCALAPPDATA%\Android\Sdk；
#   - 发布签名需自备 android/keystore/shifen-release.keystore 与 android/keystore/keystore-password.txt
#     （不随仓库提供，见 android/keystore/README.md）；-DebugOnly 可跳过发布构建与签名；
#   - 产物输出到 release/拾分-<package.json 版本>-android.apk，同时写入 SHA-256 校验文件；
param(
  [switch]$DebugOnly
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$pkg = Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = [string]$pkg.version
if (-not $version) { throw 'package.json 缺少 version 字段' }
$apkName = "拾分-$version-android.apk"
Write-Host "==> 构建版本：$version" -ForegroundColor Cyan

if (-not $env:JAVA_HOME) {
  foreach ($candidate in @('C:\Program Files\Java\jdk-21.0.12.1', 'C:\Program Files\Java\jdk-21')) {
    if (Test-Path (Join-Path $candidate 'bin\java.exe')) { $env:JAVA_HOME = $candidate; break }
  }
}
if (-not $env:JAVA_HOME) { throw '未找到 JDK 21。请设置 JAVA_HOME 后重试。' }
if (-not $env:ANDROID_HOME) {
  $defaultSdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
  if (Test-Path $defaultSdk) { $env:ANDROID_HOME = $defaultSdk }
}
if (-not $env:ANDROID_HOME) { throw '未找到 Android SDK。请设置 ANDROID_HOME 后重试。' }
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME

Write-Host '==> 1/5 构建 Web 资源' -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Web 构建失败' }

# 标准版不携带 SP 素材；清理此前 SP/标准构建同步可能留下的 /sp 目录
$staleSp = Join-Path $root 'android\app\src\main\assets\public\sp'
if (Test-Path $staleSp) { Remove-Item -LiteralPath $staleSp -Recurse -Force }

Write-Host '==> 2/5 同步 Capacitor Android 工程' -ForegroundColor Cyan
npx cap sync android
if ($LASTEXITCODE -ne 0) { throw 'Capacitor 同步失败' }

Push-Location (Join-Path $root 'android')
try {
  Write-Host '==> 3/5 Gradle 构建 Debug APK' -ForegroundColor Cyan
  & .\gradlew.bat assembleDebug --console=plain
  if ($LASTEXITCODE -ne 0) { throw 'Debug APK 构建失败' }

  if (-not $DebugOnly) {
    Write-Host '==> 4/5 Gradle 构建 Release APK（R8）' -ForegroundColor Cyan
    & .\gradlew.bat assembleRelease --console=plain
    if ($LASTEXITCODE -ne 0) { throw 'Release APK 构建失败' }
  }
} finally {
  Pop-Location
}

if (-not $DebugOnly) {
  Write-Host '==> 5/5 对齐并签名 Release APK' -ForegroundColor Cyan
  $buildTools = Get-ChildItem (Join-Path $env:ANDROID_HOME 'build-tools') -Directory | Sort-Object Name -Descending | Select-Object -First 1
  $zipalign = Join-Path $buildTools.FullName 'zipalign.exe'
  $apksigner = Join-Path $buildTools.FullName 'apksigner.bat'
  $keystore = Join-Path $root 'android\keystore\shifen-release.keystore'
  $password = (Get-Content (Join-Path $root 'android\keystore\keystore-password.txt') -Raw).Trim()
  $unsigned = Join-Path $root 'android\app\build\outputs\apk\release\app-release-unsigned.apk'
  $aligned = Join-Path $root 'android\app\build\outputs\apk\release\app-release-aligned.apk'
  $releaseDir = Join-Path $root 'release'
  New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
  $out = Join-Path $releaseDir $apkName
  & $zipalign -f -p 4 $unsigned $aligned
  if ($LASTEXITCODE -ne 0) { throw 'zipalign 失败' }
  & $apksigner sign --ks $keystore --ks-pass "pass:$password" --key-pass "pass:$password" --ks-key-alias shifen --out $out $aligned
  if ($LASTEXITCODE -ne 0) { throw 'APK 签名失败' }
  & $apksigner verify --verbose $out
  if ($LASTEXITCODE -ne 0) { throw 'APK 验签失败' }
  (Get-FileHash -Algorithm SHA256 $out).Hash | Set-Content (Join-Path $releaseDir "$apkName.sha256") -Encoding ASCII
  Write-Host "已生成：$out" -ForegroundColor Green
}

$debugApk = Join-Path $root 'android\app\build\outputs\apk\debug\app-debug.apk'
Write-Host "Debug APK：$debugApk" -ForegroundColor Green
