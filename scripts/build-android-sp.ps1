# 拾分 SP · Android SP 特别版构建脚本（Windows / PowerShell）
#
# 用法（在仓库根目录）：
#   powershell -ExecutionPolicy Bypass -File .\scripts\build-android-sp.ps1
#
# 说明：
#   - 与标准版共用源码与 Android 工程，但做三处隔离：
#       1) Web 用 SP 模式构建到 dist-sp（Vite mode sp，蓝白奶油主题/SP 素材）；
#       2) Gradle 构建类型 sp：applicationIdSuffix .sp、versionNameSuffix -SP；
#       3) Android 资源覆盖在 android/app/src/sp/res（名称、图标、启动图、SP 配色）。
#   - 输出：release/拾分SP-<package.json 版本>-android.apk + .sha256；
#   - 发布签名需自备 android/keystore/shifen-release.keystore 与 keystore-password.txt
#     （不随仓库提供，见 android/keystore/README.md）；与标准版共用同一密钥时可同时安装。
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$pkg = Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = [string]$pkg.version
if (-not $version) { throw 'package.json 缺少 version 字段' }
$spVersion = "$version-SP"
$apkName = "拾分SP-$version-android.apk"
Write-Host "==> 构建 SP 版本：$spVersion（与标准版可并存）" -ForegroundColor Cyan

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

Write-Host '==> 1/4 构建 SP Web 资源（dist-sp）' -ForegroundColor Cyan
npm run build:sp
if ($LASTEXITCODE -ne 0) { throw 'SP Web 构建失败' }

Write-Host '==> 2/4 同步 Capacitor Android 工程（SP_EDITION=1，webDir=dist-sp）' -ForegroundColor Cyan
$env:SP_EDITION = '1'
npx cap sync android
if ($LASTEXITCODE -ne 0) { throw 'Capacitor 同步失败' }

Push-Location (Join-Path $root 'android')
try {
  Write-Host '==> 3/4 Gradle 构建 SP Release APK（sp 构建类型，R8）' -ForegroundColor Cyan
  & .\gradlew.bat assembleSp --console=plain
  if ($LASTEXITCODE -ne 0) { throw 'SP Release APK 构建失败' }
} finally {
  Pop-Location
}

Write-Host '==> 4/4 对齐、签名并校验 SP APK' -ForegroundColor Cyan
$buildTools = Get-ChildItem (Join-Path $env:ANDROID_HOME 'build-tools') -Directory | Sort-Object Name -Descending | Select-Object -First 1
$zipalign = Join-Path $buildTools.FullName 'zipalign.exe'
$apksigner = Join-Path $buildTools.FullName 'apksigner.bat'
$keystore = Join-Path $root 'android\keystore\shifen-release.keystore'
$password = (Get-Content (Join-Path $root 'android\keystore\keystore-password.txt') -Raw).Trim()
$unsignedDir = Join-Path $root 'android\app\build\outputs\apk\sp'
$unsigned = Get-ChildItem $unsignedDir -Filter '*.apk' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch 'aligned' } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $unsigned) { throw "未找到 SP 未签名 APK（$unsignedDir）。请检查 Gradle 输出。" }
$aligned = Join-Path $unsignedDir 'app-sp-aligned.apk'
$releaseDir = Join-Path $root 'release'
New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
$out = Join-Path $releaseDir $apkName
& $zipalign -f -p 4 $unsigned.FullName $aligned
if ($LASTEXITCODE -ne 0) { throw 'zipalign 失败' }
& $apksigner sign --ks $keystore --ks-pass "pass:$password" --key-pass "pass:$password" --ks-key-alias shifen --out $out $aligned
if ($LASTEXITCODE -ne 0) { throw 'SP APK 签名失败' }
& $apksigner verify --verbose $out
if ($LASTEXITCODE -ne 0) { throw 'SP APK 验签失败' }
(Get-FileHash -Algorithm SHA256 $out).Hash | Set-Content (Join-Path $releaseDir "$apkName.sha256") -Encoding ASCII
Write-Host "已生成：$out" -ForegroundColor Green
Write-Host "版本：$spVersion（applicationId com.shifen.exam.sp）" -ForegroundColor Green
