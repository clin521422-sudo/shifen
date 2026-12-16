; 拾分 Windows 桌面版 · Inno Setup 安装脚本
; 由 scripts/build-desktop.ps1 传入以下宏：
;   MyAppDir, MyAppExeName, MyAppName, MyAppVersion, MyAppSetupName, MyAppIcon,
;   MyAppId, MyAppSourceDir, MyAppOutputDir

#ifndef MyAppName
  #define MyAppName "拾分"
#endif
#ifndef MyAppExeName
  #define MyAppExeName "拾分.exe"
#endif
#ifndef MyAppDir
  #define MyAppDir "拾分-2.2.0-win-x64"
#endif
#ifndef MyAppVersion
  #define MyAppVersion "2.2.0"
#endif
#ifndef MyAppSetupName
  #define MyAppSetupName "拾分-2.2.0-win-x64-setup"
#endif
#ifndef MyAppIcon
  #define MyAppIcon "desktop\build\icon.ico"
#endif
#ifndef MyAppId
  #define MyAppId "com.shifen.exam.desktop"
#endif
#ifndef MyAppSourceDir
  #define MyAppSourceDir "release\win\" + MyAppDir
#endif
#ifndef MyAppFileVersion
  #define MyAppFileVersion "2.2.0.0"
#endif
#ifndef MyAppOutputDir
  #define MyAppOutputDir "release"
#endif

[Setup]
AppId={#MyAppId}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppName}
DefaultDirName={localappdata}\Programs\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir={#MyAppOutputDir}
OutputBaseFilename={#MyAppSetupName}
SetupIconFile={#MyAppIcon}
UninstallDisplayIcon={app}\{#MyAppExeName}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
VersionInfoVersion={#MyAppFileVersion}
VersionInfoProductName={#MyAppName}
VersionInfoProductVersion={#MyAppFileVersion}
VersionInfoDescription={#MyAppName} · 考试背记与模拟训练 Windows 桌面版

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#MyAppSourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#MyAppName}}"; Flags: nowait postinstall skipifsilent
