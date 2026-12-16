param(
  [ValidateSet('standard', 'sp', 'both')]
  [string]$Edition = 'both',
  [switch]$SkipWebBuild,
  [switch]$SkipZip,
  [switch]$SkipInstaller
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$pkg = Get-Content 'package.json' -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $pkg.version
$utf8Bom = New-Object System.Text.UTF8Encoding($true)
$utf8 = New-Object System.Text.UTF8Encoding($false)
$csc = @(
  'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe',
  'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe'
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) { throw '未找到 .NET Framework csc.exe，无法编译桌面启动器。' }
$nodeExe = (Get-Command node -ErrorAction Stop).Source
$launcherDir = Join-Path $root 'desktop\launcher'
$programCs = Join-Path $launcherDir 'Program.cs'
if (-not (Test-Path $programCs)) { throw '缺少 desktop\launcher\Program.cs。' }

$iscc = @(
  'C:\Program Files (x86)\Inno Setup 6\ISCC.exe',
  'C:\Program Files\Inno Setup 6\ISCC.exe',
  (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe')
) | Where-Object { Test-Path $_ } | Select-Object -First 1

function Build-One([string]$which) {
  $isSp = $which -eq 'sp'
  $product = if ($isSp) { '拾分 SP' } else { '拾分' }
  $exeName = if ($isSp) { '拾分SP.exe' } else { '拾分.exe' }
  $artifact = if ($isSp) { "拾分SP-$version-win-x64" } else { "拾分-$version-win-x64" }
  $editionId = if ($isSp) { 'sp' } else { 'standard' }
  $displayVersion = if ($isSp) { "$version-SP" } else { $version }
  $icon = if ($isSp) { 'desktop\build\icon-sp.ico' } else { 'desktop\build\icon.ico' }
  $webSource = if ($isSp) { 'dist-sp' } else { 'dist' }
  $port = if ($isSp) { 8788 } else { 8787 }

  Write-Host ''
  Write-Host "===== 构建 Windows 桌面版：$product $displayVersion ====="
  if (-not $SkipWebBuild) {
    if ($isSp) { & npm.cmd run build:sp } else { & npm.cmd run build }
    if ($LASTEXITCODE -ne 0) { throw "$product Web 构建失败。" }
  }
  if (-not (Test-Path (Join-Path $webSource 'index.html'))) {
    throw "缺少 $webSource\index.html，请先构建 Web 或去掉 -SkipWebBuild。"
  }

  $outRoot = Join-Path $root 'release\win'
  $appDir = Join-Path $outRoot $artifact
  if (Test-Path $appDir) { Remove-Item $appDir -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $appDir, (Join-Path $appDir 'runtime'), (Join-Path $appDir 'web') | Out-Null

  Copy-Item $nodeExe (Join-Path $appDir 'runtime\node.exe') -Force
  Copy-Item (Join-Path $root 'server.mjs') (Join-Path $appDir 'server.mjs') -Force
  Copy-Item (Join-Path $root "$webSource\*") (Join-Path $appDir 'web') -Recurse -Force
  try {
    $nodeLicense = Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/nodejs/node/main/LICENSE' -TimeoutSec 10
    [System.IO.File]::WriteAllText((Join-Path $appDir 'runtime\LICENSE.txt'), $nodeLicense.Content, $utf8)
  } catch {
    Write-Host '（跳过 Node LICENSE 下载；不影响运行）'
  }

  $buildDir = Join-Path $root "_work\desktop\build\$editionId"
  New-Item -ItemType Directory -Force -Path $buildDir | Out-Null
  $buildInfo = @"
internal static class BuildInfo
{
    public const string ProductName = "$product";
    public const string DataDirName = "$product";
    public const string Edition = "$editionId";
    public const string Version = "$displayVersion";
    public const string WindowTitlePrefix = "$product ·";
    public const int Port = $port;
    public const bool IsSp = $(if ($isSp) { 'true' } else { 'false' });
}
"@
  [System.IO.File]::WriteAllText((Join-Path $buildDir 'BuildInfo.g.cs'), $buildInfo, $utf8Bom)
  $assemblyInfo = @"
using System.Reflection;
[assembly: AssemblyTitle("$product")]
[assembly: AssemblyProduct("$product")]
[assembly: AssemblyDescription("$product · 考试背记与模拟训练（Windows 桌面版）")]
[assembly: AssemblyCompany("$product")]
[assembly: AssemblyFileVersion("$version.0")]
[assembly: AssemblyVersion("$version.0")]
"@
  [System.IO.File]::WriteAllText((Join-Path $buildDir 'AssemblyInfo.g.cs'), $assemblyInfo, $utf8Bom)

  $exePath = Join-Path $appDir $exeName
  & $csc /nologo /target:winexe /platform:anycpu /optimize+ /win32icon:"$root\$icon" /out:"$exePath" /reference:System.Windows.Forms.dll "$programCs" (Join-Path $buildDir 'BuildInfo.g.cs') (Join-Path $buildDir 'AssemblyInfo.g.cs')
  if ($LASTEXITCODE -ne 0) { throw "$product 启动器编译失败。" }

  $readme = @"
$product · Windows 桌面版 $displayVersion

启动
  双击「$exeName」即可。首次启动会打开一个独立的应用窗口；关闭这个窗口即可退出。

环境
  使用 Windows 10/11 自带的 Microsoft Edge 显示界面；本包已包含 Node 运行时，不需要另装 Node.js。
  本程序不联网（只有你在设置里主动使用 AI 时才会访问你填写的 API 地址）。

局域网（iPad / 手机）
  桌面版默认在同一 Wi-Fi 下允许其它设备访问；打开「设置 → 局域网访问（iPad / 手机）」可看到地址和二维码。
  iPad 用 Safari 打开该地址即可；首次监听局域网时如 Windows 防火墙询问，请允许“专用网络”。
  如果只想本机使用，可以在命令行用「拾分.exe --local」（SP 为「拾分SP.exe --local」）启动。

数据
  学习进度、错题、设置保存在本机 Edge 的独立应用 profile 中（%APPDATA%\$product\edge-profile）。
  与浏览器版、安卓版互不共享；迁移请用「设置 → 学习数据 → 导出备份 / 导入备份」。
  日志：%APPDATA%\$product\logs。

说明
  这是绿色便携版：解压后即可使用，不写注册表、不需要管理员权限。
  若 Windows 提示“未知发布者”，这是因为安装包尚未做代码签名，选择“仍要运行”即可。
"@
  [System.IO.File]::WriteAllText((Join-Path $appDir '使用说明.txt'), $readme, $utf8Bom)

  if (-not $SkipZip) {
    $zipPath = Join-Path $root "release\$artifact.zip"
    if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
    Write-Host "正在压缩 $artifact ..."
    Compress-Archive -Path (Join-Path $appDir '*') -DestinationPath $zipPath -CompressionLevel Optimal -Force
    $zipHash = (Get-FileHash $zipPath -Algorithm SHA256).Hash
    Write-Host ("ZIP：{0}（{1:N0} 字节；SHA-256 {2}）" -f $zipPath, (Get-Item $zipPath).Length, $zipHash)
  }

  if (-not $SkipInstaller) {
    if (-not $iscc) {
      Write-Host '未找到 Inno Setup（ISCC.exe），已跳过安装包；便携版/ZIP 已生成。'
    } else {
      $setupName = if ($isSp) { "拾分SP-$version-win-x64-setup" } else { "拾分-$version-win-x64-setup" }
      $setupPath = Join-Path $root "release\$setupName.exe"
      if (Test-Path $setupPath) { Remove-Item $setupPath -Force }
      & $iscc "/DMyAppDir=$artifact" "/DMyAppExeName=$exeName" "/DMyAppName=$product" "/DMyAppVersion=$displayVersion" "/DMyAppSetupName=$setupName" "/DMyAppIcon=$root\$icon" "/DMyAppId=$(if ($isSp) { 'com.shifen.exam.desktop.sp' } else { 'com.shifen.exam.desktop' })" "/DMyAppSourceDir=$appDir" "/DMyAppOutputDir=$(Join-Path $root 'release')" "/DMyAppFileVersion=$version.0" (Join-Path $root 'desktop\installer.iss')
      if ($LASTEXITCODE -ne 0) { throw "$product 安装包编译失败。" }
      $setupHash = (Get-FileHash $setupPath -Algorithm SHA256).Hash
      Write-Host ("安装包：{0}（{1:N0} 字节；SHA-256 {2}）" -f $setupPath, (Get-Item $setupPath).Length, $setupHash)
    }
  }

  Write-Host "便携版目录：$appDir"
}

$targets = if ($Edition -eq 'both') { @('standard', 'sp') } else { @($Edition) }
foreach ($target in $targets) {
  Build-One $target
}
exit 0
