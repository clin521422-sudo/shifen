using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class Program
{
    private static readonly string BaseDir = AppDomain.CurrentDomain.BaseDirectory;
    private static readonly string DataDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        BuildInfo.DataDirName);
    private static readonly string LogDir = Path.Combine(DataDir, "logs");
    private static readonly string EdgeProfileDir = Path.Combine(DataDir, "edge-profile");

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            Directory.CreateDirectory(LogDir);
            Log("launcher start; pid=" + Process.GetCurrentProcess().Id + "; base=" + BaseDir);

            bool localOnly = false;
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--local" || args[i] == "--localhost") localOnly = true;
            }

            string nodePath = Path.Combine(BaseDir, "runtime\\node.exe");
            string serverPath = Path.Combine(BaseDir, "server.mjs");
            string webDir = Path.Combine(BaseDir, "web");
            if (!File.Exists(nodePath) || !File.Exists(serverPath) || !File.Exists(Path.Combine(webDir, "index.html")))
            {
                Fail("应用文件不完整：找不到 runtime\\node.exe、server.mjs 或 web\\index.html。\n请重新解压/安装桌面版。");
                return 1;
            }

            string health = FetchHealth(1200);
            bool sameServer = IsSameEdition(health);
            if (health != null && !sameServer && health.IndexOf("\"app\":\"shifen\"", StringComparison.Ordinal) >= 0)
            {
                Fail("端口 " + BuildInfo.Port + " 上运行着另一个拾分版本。\n请先关闭那个版本，再重新打开本应用。");
                return 1;
            }

            Process serverProc = null;
            bool startedServer = false;
            if (!sameServer)
            {
                serverProc = StartServer(nodePath, serverPath, webDir, localOnly);
                startedServer = true;
                Log("local server listening on " + (localOnly ? "127.0.0.1" : "0.0.0.0") + ":" + BuildInfo.Port.ToString(CultureInfo.InvariantCulture));
                string lastHealth;
                bool ready = WaitForServer(serverProc, 25000, out lastHealth);
                if (!ready)
                {
                    string detail = "";
                    if (serverProc != null && serverProc.HasExited)
                    {
                        detail += "（服务进程退出码 " + serverProc.ExitCode.ToString(CultureInfo.InvariantCulture) + "）";
                    }
                    Kill(serverProc);
                    Fail("本地服务未能在端口 " + BuildInfo.Port + " 启动" + detail + "。\n" +
                         "可能端口被其他程序占用，或安全软件拦截了本地服务。\n" +
                         "服务日志：" + Path.Combine(LogDir, "launcher.log") + "\n" +
                         "应用日志：" + LogDir);
                    return 1;
                }
                Log("local server started; pid=" + serverProc.Id);
            }
            else
            {
                Log("reuse existing local server on port " + BuildInfo.Port);
            }

            string edgePath = FindEdge();
            if (edgePath == null)
            {
                Kill(serverProc);
                Fail("没有找到 Microsoft Edge。\n拾分桌面版需要系统自带的 Microsoft Edge 来显示界面（Windows 10/11 通常已安装）。\n请安装 Edge 后重试，或改用浏览器访问。");
                return 1;
            }

            Process edge = null;
            DateTime edgeStart = DateTime.UtcNow;
            try
            {
                edge = StartEdge(edgePath, webDir);
                Log("edge started; pid=" + (edge != null ? edge.Id.ToString(CultureInfo.InvariantCulture) : "?"));

                // Edge 可能把请求交给同一 profile 的已有进程后自身立即退出（handoff）。
                // 因此先等待「应用窗口出现」或「启动的进程退出」，不能只看进程退出就停服务。
                bool appWindowSeen = false;
                DateTime lookUntil = edgeStart.AddSeconds(20);
                while (DateTime.UtcNow < lookUntil)
                {
                    if (AnyAppWindow())
                    {
                        appWindowSeen = true;
                        break;
                    }
                    if (edge == null || edge.HasExited) break;
                    Thread.Sleep(300);
                }

                if (edge != null && !edge.HasExited)
                {
                    // 常规情况：这个 Edge 进程持有应用窗口，等用户关闭窗口后再停服务。
                    edge.WaitForExit();
                    double seconds = (DateTime.UtcNow - edgeStart).TotalSeconds;
                    Log("edge process exited after " + seconds.ToString("0.0", CultureInfo.InvariantCulture) + "s");
                    if (startedServer)
                    {
                        Kill(serverProc);
                        Log("local server stopped");
                    }
                }
                else
                {
                    double seconds = (DateTime.UtcNow - edgeStart).TotalSeconds;
                    Log("edge process exited after " + seconds.ToString("0.0", CultureInfo.InvariantCulture) + "s");

                    if (!appWindowSeen)
                    {
                        // 给接管窗口的 Edge 实例留出加载时间（首次启动/杀软扫描时可能需要几秒）。
                        DateTime windowUntil = DateTime.UtcNow.AddSeconds(20);
                        while (DateTime.UtcNow < windowUntil)
                        {
                            if (AnyAppWindow())
                            {
                                appWindowSeen = true;
                                break;
                            }
                            Thread.Sleep(300);
                        }
                    }

                    if (appWindowSeen)
                    {
                        // 窗口由已有 Edge 进程持有：只要应用窗口还在，服务就必须继续运行。
                        Log("edge window detected; keep local server while app window is open");
                        while (AnyAppWindow()) Thread.Sleep(500);
                        Log("app window closed");
                        if (startedServer)
                        {
                            Kill(serverProc);
                            Log("local server stopped");
                        }
                    }
                    else
                    {
                        if (startedServer)
                        {
                            Kill(serverProc);
                            Log("no app window detected; local server stopped");
                        }
                        Fail("Microsoft Edge 已启动但没有检测到「" + BuildInfo.ProductName + "」窗口。\n" +
                             "请确认 Edge 可以正常打开，然后重试。\n" +
                             "也可以直接访问 http://127.0.0.1:" + BuildInfo.Port.ToString(CultureInfo.InvariantCulture) + "。");
                        return 1;
                    }
                }
            }
            catch (Exception ex)
            {
                Log("edge launch failed: " + ex);
                Kill(serverProc);
                Fail("无法启动 Microsoft Edge：\n" + ex.Message);
                return 1;
            }

            Log("launcher exit");
            return 0;
        }
        catch (Exception ex)
        {
            Log("fatal: " + ex);
            Fail("拾分桌面版启动失败：\n" + ex.Message);
            return 1;
        }
    }

    private static string FetchHealth(int timeoutMs)
    {
        try
        {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + BuildInfo.Port.ToString(CultureInfo.InvariantCulture) + "/api/health");
            request.Method = "GET";
            request.Timeout = timeoutMs;
            request.ReadWriteTimeout = timeoutMs;
            request.Proxy = null;
            request.KeepAlive = false;
            using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
            using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
            {
                return reader.ReadToEnd();
            }
        }
        catch
        {
            return null;
        }
    }

    private static bool IsSameEdition(string health)
    {
        if (health == null) return false;
        return health.IndexOf("\"app\":\"shifen\"", StringComparison.Ordinal) >= 0
            && health.IndexOf("\"edition\":\"" + BuildInfo.Edition + "\"", StringComparison.Ordinal) >= 0;
    }

    private static Process StartServer(string nodePath, string serverPath, string webDir, bool localOnly)
    {
        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = nodePath;
        psi.Arguments = Quote(serverPath) + (BuildInfo.IsSp ? " --sp" : "");
        psi.WorkingDirectory = BaseDir;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.WindowStyle = ProcessWindowStyle.Hidden;
        // 桌面版默认同时监听局域网，方便 iPad / 手机访问；加 --local 可恢复仅本机。
        psi.EnvironmentVariables["HOST"] = localOnly ? "127.0.0.1" : "0.0.0.0";
        psi.EnvironmentVariables["PORT"] = BuildInfo.Port.ToString(CultureInfo.InvariantCulture);
        psi.EnvironmentVariables["SHIFEN_EDITION"] = BuildInfo.Edition;
        psi.EnvironmentVariables["SHIFEN_APP_VERSION"] = BuildInfo.Version;
        psi.EnvironmentVariables["SHIFEN_DIST_DIR"] = webDir;
        psi.EnvironmentVariables["SHIFEN_PUBLIC_DIR"] = webDir;
        psi.EnvironmentVariables["SHIFEN_LOG_DIR"] = LogDir;
        return Process.Start(psi);
    }

    private static bool WaitForServer(Process serverProc, int timeoutMs, out string lastHealth)
    {
        lastHealth = null;
        DateTime start = DateTime.UtcNow;
        while ((DateTime.UtcNow - start).TotalMilliseconds < timeoutMs)
        {
            string health = FetchHealth(900);
            if (health != null)
            {
                lastHealth = health;
                if (IsSameEdition(health)) return true;
                if (health.IndexOf("\"app\":\"shifen\"", StringComparison.Ordinal) >= 0) return false;
            }
            if (serverProc != null && serverProc.HasExited) return false;
            Thread.Sleep(300);
        }
        return false;
    }

    private static string FindEdge()
    {
        string[] roots = new string[]
        {
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        };
        string[] rels = new string[]
        {
            "Microsoft\\Edge\\Application\\msedge.exe",
            "Microsoft\\Edge Beta\\Application\\msedge.exe",
            "Microsoft\\Edge Dev\\Application\\msedge.exe",
        };
        for (int r = 0; r < roots.Length; r++)
        {
            if (string.IsNullOrEmpty(roots[r])) continue;
            for (int i = 0; i < rels.Length; i++)
            {
                string candidate = Path.Combine(roots[r], rels[i]);
                if (File.Exists(candidate)) return candidate;
            }
        }
        return null;
    }

    private static Process StartEdge(string edgePath, string webDir)
    {
        string url = "http://127.0.0.1:" + BuildInfo.Port.ToString(CultureInfo.InvariantCulture) + "/";
        StringBuilder arguments = new StringBuilder();
        arguments.Append("--app=").Append(url).Append(" ");
        arguments.Append("--user-data-dir=").Append(Quote(EdgeProfileDir)).Append(" ");
        arguments.Append("--no-first-run --no-default-browser-check --disable-background-mode ");
        arguments.Append("--window-size=1280,900 ");
        string debugPort = Environment.GetEnvironmentVariable("SHIFEN_DESKTOP_DEBUG_PORT");
        if (!string.IsNullOrEmpty(debugPort)) arguments.Append("--remote-debugging-port=").Append(debugPort).Append(" ");

        ProcessStartInfo psi = new ProcessStartInfo(edgePath, arguments.ToString());
        psi.UseShellExecute = false;
        psi.WorkingDirectory = BaseDir;
        return Process.Start(psi);
    }

    private static bool AnyAppWindow()
    {
        try
        {
            Process[] processes = Process.GetProcessesByName("msedge");
            for (int i = 0; i < processes.Length; i++)
            {
                try
                {
                    string title = processes[i].MainWindowTitle;
                    if (!string.IsNullOrEmpty(title) && title.StartsWith(BuildInfo.WindowTitlePrefix, StringComparison.Ordinal)) return true;
                }
                catch
                {
                    // 单个进程访问失败时忽略
                }
                finally
                {
                    processes[i].Dispose();
                }
            }
        }
        catch
        {
            // ignore
        }
        return false;
    }

    private static string Quote(string value)
    {
        return "\"" + value.Replace("\"", "\\\"") + "\"";
    }

    private static void Kill(Process process)
    {
        if (process == null) return;
        try
        {
            if (!process.HasExited) process.Kill();
        }
        catch
        {
            // 退出阶段忽略
        }
    }

    private static void Log(string message)
    {
        try
        {
            Directory.CreateDirectory(LogDir);
            File.AppendAllText(
                Path.Combine(LogDir, "launcher.log"),
                DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture) + " " + message + Environment.NewLine,
                Encoding.UTF8);
        }
        catch
        {
            // 日志写失败不影响启动
        }
    }

    private static void Fail(string message)
    {
        Log("ERROR: " + message);
        try
        {
            MessageBox.Show(message, BuildInfo.ProductName, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        catch
        {
            // 无交互桌面时忽略
        }
    }
}
