using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Youth Ignite 2026 - LED Wall Stage Controller")]
[assembly: AssemblyDescription("Offline LED Wall & Stage Presentation Software created for the Youth Ignite 2026 Media Team.")]
[assembly: AssemblyProduct("Youth Ignite 2026 LED Wall Stage Controller")]
[assembly: AssemblyCompany("Youth Ignite Media Team")]
[assembly: AssemblyCopyright("Youth Ignite 2026 - Momentum in Motion: UNSTOPPABLE")]
[assembly: AssemblyVersion("2.7.0.0")]
[assembly: AssemblyFileVersion("2.7.0.0")]

namespace YouthIgniteStageApp
{
    static class Program
    {
        private static Mutex _singleInstanceMutex;

        [STAThread]
        static void Main()
        {
            bool createdNew;
            _singleInstanceMutex = new Mutex(true, "Local\\YouthIgnite2026_LEDWall_SingleInstance", out createdNew);
            if (!createdNew)
            {
                MessageBox.Show(
                    "Youth Ignite 2026 LED Wall Controller is already running.\nCheck your taskbar for the open launcher window.",
                    "Youth Ignite 2026",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );
                return;
            }

            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += (s, e) => LogSafeError("UIThread", e.Exception);
            AppDomain.CurrentDomain.UnhandledException += (s, e) => LogSafeError("AppDomain", e.ExceptionObject as Exception);

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new LauncherForm());

            try { _singleInstanceMutex.ReleaseMutex(); } catch { }
            _singleInstanceMutex.Dispose();
        }

        internal static void LogSafeError(string source, Exception ex)
        {
            try
            {
                string dir = EmbeddedHttpServer.ResolvePersistentDataDir();
                string logPath = Path.Combine(dir, "server-errors.log");
                string line = "[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "] " + source + ": " + (ex != null ? ex.Message : "Unknown") + Environment.NewLine;
                File.AppendAllText(logPath, line, Encoding.UTF8);
            }
            catch { }
        }
    }

    sealed class EmbeddedHttpServer : IDisposable
    {
        private static readonly Regex SafeKeyRegex = new Regex("^[a-zA-Z0-9_-]{1,80}$", RegexOptions.Compiled);
        private static readonly Regex SafeBackupIdRegex = new Regex("^(songbook|content)_[0-9]{8}_[0-9]{6}_[0-9]{3}$", RegexOptions.Compiled);

        private readonly TcpListener _listener;
        private readonly Dictionary<string, byte[]> _assets;
        private readonly Dictionary<string, string> _mimeTypes;
        private readonly Dictionary<string, DateTime> _lastBackupUtc = new Dictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase);
        private readonly Thread _thread;
        private readonly object _diskLock = new object();
        private readonly object _cmdLock = new object();
        private readonly ManualResetEventSlim _cmdAckEvent = new ManualResetEventSlim(false);
        private string _pendingCmdId = "";
        private string _pendingCmdAction = "";
        private volatile bool _running;

        public int Port { get; private set; }
        public string BaseUrl { get { return "http://127.0.0.1:" + Port; } }
        public string DataRoot { get; private set; }
        public DateTime? LastSavedLocalTime { get; private set; }
        public Action OnLaunchStageRequested { get; set; }
        public Action OnCloseStageRequested { get; set; }
        public Action<bool> OnExitAppRequested { get; set; }
        public Action<DateTime> OnDataSaved { get; set; }
        public string KvDir { get { return Path.Combine(DataRoot, "kv"); } }
        public string BackupsDir { get { return Path.Combine(DataRoot, "backups"); } }
        public string DecksDir { get { return Path.Combine(DataRoot, "decks"); } }
        public string MediaDir { get { return Path.Combine(DataRoot, "media"); } }

        public EmbeddedHttpServer() : this(ResolvePersistentDataDir()) { }

        public EmbeddedHttpServer(string customDataRoot)
        {
            ThreadPool.SetMinThreads(64, 64);
            DataRoot = customDataRoot;
            Directory.CreateDirectory(KvDir);
            Directory.CreateDirectory(BackupsDir);
            Directory.CreateDirectory(DecksDir);
            Directory.CreateDirectory(MediaDir);
            CleanupStaleTempFiles();

            _assets = LoadEmbeddedAssets();
            _mimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                { ".html", "text/html; charset=utf-8" },
                { ".css",  "text/css; charset=utf-8" },
                { ".js",   "application/javascript; charset=utf-8" },
                { ".svg",  "image/svg+xml" },
                { ".ico",  "image/x-icon" },
                { ".json", "application/json; charset=utf-8" },
                { ".pdf",  "application/pdf" },
                { ".png",  "image/png" },
                { ".jpg",  "image/jpeg" },
                { ".jpeg", "image/jpeg" },
                { ".webp", "image/webp" },
                { ".gif",  "image/gif" },
                { ".mp4",  "video/mp4" },
                { ".webm", "video/webm" },
                { ".mov",  "video/quicktime" },
                { ".m4v",  "video/mp4" },
                { ".ogg",  "video/ogg" },
                { ".woff2","font/woff2" },
                { ".ttf",  "font/ttf" }
            };

            try
            {
                _listener = new TcpListener(IPAddress.Loopback, 42826);
                _listener.Start();
            }
            catch
            {
                _listener = new TcpListener(IPAddress.Loopback, 0);
                _listener.Start();
            }

            Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
            _running = true;

            _thread = new Thread(AcceptLoop) { IsBackground = true };
            _thread.Start();
        }

        public static string ResolvePersistentDataDir()
        {
            // Portable mode: try saving right beside the .exe in YouthIgnite2026-Data\
            try
            {
                string exeDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
                if (!string.IsNullOrEmpty(exeDir))
                {
                    string portableDir = Path.Combine(exeDir, "YouthIgnite2026-Data");
                    Directory.CreateDirectory(portableDir);
                    string probe = Path.Combine(portableDir, ".write_test");
                    File.WriteAllText(probe, "ok");
                    File.Delete(probe);
                    return portableDir;
                }
            }
            catch
            {
                // Fall back to LocalAppData if .exe is in a read-only folder (e.g. Program Files)
            }

            string fallback = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "YouthIgnite2026-LEDWall",
                "Data"
            );
            Directory.CreateDirectory(fallback);
            return fallback;
        }

        private static Dictionary<string, byte[]> LoadEmbeddedAssets()
        {
            var dict = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
            var asm = Assembly.GetExecutingAssembly();
            foreach (string resName in asm.GetManifestResourceNames())
            {
                using (Stream s = asm.GetManifestResourceStream(resName))
                {
                    if (s == null) continue;
                    using (var ms = new MemoryStream())
                    {
                        s.CopyTo(ms);
                        byte[] raw = ms.ToArray();
                        // Replace external Google Fonts stylesheet with local embedded offline fonts.css (zero Wi-Fi, exact poster fonts!)
                        if (resName.EndsWith(".html", StringComparison.OrdinalIgnoreCase))
                        {
                            string html = Encoding.UTF8.GetString(raw);
                            html = Regex.Replace(
                                html,
                                "<link[^>]*rel=\"preconnect\"[^>]*https://fonts\\.(?:googleapis|gstatic)\\.com[^>]*>",
                                "",
                                RegexOptions.IgnoreCase | RegexOptions.Singleline
                            );
                            html = Regex.Replace(
                                html,
                                "<link[^>]*https://fonts\\.googleapis\\.com/css2[^>]*>",
                                "<link rel=\"stylesheet\" href=\"fonts.css\" />",
                                RegexOptions.IgnoreCase | RegexOptions.Singleline
                            );
                            raw = Encoding.UTF8.GetBytes(html);
                        }
                        dict[resName] = raw;
                    }
                }
            }
            return dict;
        }

        private void CleanupStaleTempFiles()
        {
            string[] dirs = { DataRoot, KvDir, DecksDir, MediaDir };
            foreach (string d in dirs)
            {
                try
                {
                    if (!Directory.Exists(d)) continue;
                    foreach (string f in Directory.GetFiles(d, "*.tmp"))
                    {
                        SafeDeleteFile(f);
                    }
                }
                catch { }
            }
        }

        private static void AtomicReplaceFile(string tmpPath, string targetPath)
        {
            for (int attempt = 0; attempt < 10; attempt++)
            {
                try
                {
                    if (File.Exists(targetPath))
                    {
                        try
                        {
                            File.Replace(tmpPath, targetPath, null, true);
                            return;
                        }
                        catch
                        {
                            File.Delete(targetPath);
                        }
                    }
                    File.Move(tmpPath, targetPath);
                    return;
                }
                catch
                {
                    if (attempt == 9) throw;
                    Thread.Sleep(60 + attempt * 40);
                }
            }
        }

        private void AcceptLoop()
        {
            while (_running)
            {
                try
                {
                    TcpClient client = _listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(_ => HandleClient(client));
                }
                catch (Exception ex)
                {
                    if (!_running) break;
                    Program.LogSafeError("AcceptLoop", ex);
                    Thread.Sleep(50);
                }
            }
        }

        private bool IsSameOriginAllowed(HttpRequestData req)
        {
            if (!string.IsNullOrEmpty(req.SecFetchSite) &&
                !string.Equals(req.SecFetchSite, "same-origin", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(req.SecFetchSite, "none", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            if (string.IsNullOrEmpty(req.Origin)) return true;
            return string.Equals(req.Origin, BaseUrl, StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(req.Origin, "http://localhost:" + Port, StringComparison.OrdinalIgnoreCase);
        }

        private void HandleClient(TcpClient client)
        {
            HttpRequestData req = null;
            using (client)
            {
                try
                {
                    client.NoDelay = true;
                    client.SendBufferSize = 524288;
                    client.ReceiveBufferSize = 262144;
                    client.ReceiveTimeout = 30000;
                    client.SendTimeout = 60000;
                    try { client.LingerState = new LingerOption(true, 2); } catch { }
                    using (NetworkStream stream = client.GetStream())
                    {
                        try
                        {
                            req = ReadHttpRequest(stream);
                            if (req == null || string.IsNullOrEmpty(req.Method)) return;
                            if (req.PayloadTooLarge)
                            {
                                WriteJson(stream, "413 Payload Too Large", "{\"ok\":false,\"reason\":\"payload-too-large\"}");
                                return;
                            }

                            string rawPath = req.Path;
                            string query = "";
                            int qIdx = rawPath.IndexOf('?');
                            if (qIdx >= 0)
                            {
                                query = rawPath.Substring(qIdx + 1);
                                rawPath = rawPath.Substring(0, qIdx);
                            }

                            // API Routes (Real Disk Persistence + PowerPoint Conversion)
                            if (rawPath.StartsWith("/api/", StringComparison.OrdinalIgnoreCase))
                            {
                                if (!IsSameOriginAllowed(req))
                                {
                                    WriteJson(stream, "403 Forbidden", "{\"ok\":false,\"reason\":\"forbidden-origin\"}");
                                    return;
                                }
                                HandleApiRoute(stream, req, rawPath, query);
                                return;
                            }

                            bool isHead = string.Equals(req.Method, "HEAD", StringComparison.OrdinalIgnoreCase);
                            if (!isHead && !string.Equals(req.Method, "GET", StringComparison.OrdinalIgnoreCase))
                            {
                                WriteResponse(stream, "405 Method Not Allowed", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Method Not Allowed"));
                                return;
                            }

                            string clean = rawPath.TrimStart('/');
                            try { clean = Uri.UnescapeDataString(clean); } catch { }
                            if (string.IsNullOrEmpty(clean)) clean = "index.html";

                            byte[] body;
                            if (_assets.TryGetValue(clean, out body))
                            {
                                string ext = Path.GetExtension(clean);
                                string contentType;
                                if (!_mimeTypes.TryGetValue(ext, out contentType))
                                {
                                    contentType = "application/octet-stream";
                                }
                                WriteResponse(stream, "200 OK", contentType, body, isHead);
                            }
                            else
                            {
                                WriteResponse(stream, "404 Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not Found"), isHead);
                            }
                        }
                        finally
                        {
                            GracefulShutdownSocket(client, stream);
                        }
                    }
                }
                catch
                {
                    // Ignore transient client disconnects
                }
                finally
                {
                    if (req != null && !string.IsNullOrEmpty(req.TempBodyFile))
                    {
                        try { if (File.Exists(req.TempBodyFile)) File.Delete(req.TempBodyFile); } catch { }
                    }
                }
            }
        }

        private static void GracefulShutdownSocket(TcpClient client, NetworkStream stream)
        {
            try
            {
                if (client == null || client.Client == null || !client.Connected) return;
                client.Client.Shutdown(SocketShutdown.Send);
                client.ReceiveTimeout = 150;
                byte[] drain = new byte[256];
                while (stream.Read(drain, 0, drain.Length) > 0) { }
            }
            catch { }
        }

        private void HandleApiRoute(NetworkStream stream, HttpRequestData req, string path, string query)
        {
            string method = req.Method.ToUpperInvariant();

            // 1. Health & Desktop Discovery
            if (path == "/api/health" && method == "GET")
            {
                string json = "{\"ok\":true,\"desktop\":true,\"dataDir\":\"" + JsonEscape(DataRoot) + "\"}";
                WriteJson(stream, "200 OK", json);
                return;
            }

            // 2. Key-Value JSON Store on Disk (/api/kv/<key>)
            if (path.StartsWith("/api/kv/", StringComparison.OrdinalIgnoreCase))
            {
                string key = path.Substring("/api/kv/".Length);
                if (!SafeKeyRegex.IsMatch(key))
                {
                    WriteJson(stream, "400 Bad Request", "{\"ok\":false,\"reason\":\"invalid-key\"}");
                    return;
                }
                string filePath = Path.Combine(KvDir, key + ".json");

                if (method == "GET")
                {
                    byte[] data = null;
                    lock (_diskLock)
                    {
                        if (File.Exists(filePath)) data = File.ReadAllBytes(filePath);
                    }
                    if (data == null)
                    {
                        WriteJson(stream, "404 Not Found", "{\"ok\":false,\"found\":false}");
                    }
                    else
                    {
                        WriteResponse(stream, "200 OK", "application/json; charset=utf-8", data);
                    }
                    return;
                }

                if (method == "POST" || method == "PUT")
                {
                    lock (_diskLock)
                    {
                        if ((string.Equals(key, "songbook", StringComparison.OrdinalIgnoreCase) ||
                             string.Equals(key, "content", StringComparison.OrdinalIgnoreCase)) &&
                            File.Exists(filePath))
                        {
                            CreateRollingBackup(key.ToLowerInvariant(), filePath, false);
                        }
                        string tmp = filePath + ".tmp";
                        if (req.TempBodyFile != null && File.Exists(req.TempBodyFile))
                        {
                            SafeDeleteFile(tmp);
                            File.Move(req.TempBodyFile, tmp);
                            req.TempBodyFile = null;
                        }
                        else
                        {
                            File.WriteAllBytes(tmp, req.Body ?? new byte[0]);
                        }
                        AtomicReplaceFile(tmp, filePath);
                    }
                    if (string.Equals(key, "songbook", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(key, "content", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(key, "lyrics_prefs", StringComparison.OrdinalIgnoreCase))
                    {
                        NotifyDataSaved();
                    }
                    WriteJson(stream, "200 OK", "{\"ok\":true}");
                    return;
                }

                if (method == "DELETE")
                {
                    lock (_diskLock)
                    {
                        if (File.Exists(filePath)) File.Delete(filePath);
                    }
                    WriteJson(stream, "200 OK", "{\"ok\":true}");
                    return;
                }
            }

            // 3. Message Decks Store on Disk (/api/decks, /api/decks/meta/<id>, /api/decks/blob/<id>)
            if (path == "/api/decks" && method == "GET")
            {
                WriteJson(stream, "200 OK", BuildDirectoryMetaArrayJson(DecksDir));
                return;
            }
            if (path.StartsWith("/api/decks/meta/", StringComparison.OrdinalIgnoreCase))
            {
                string id = path.Substring("/api/decks/meta/".Length);
                HandleBinaryOrMetaRoute(stream, method, DecksDir, id, ".meta.json", "application/json; charset=utf-8", req);
                return;
            }
            if (path.StartsWith("/api/decks/blob/", StringComparison.OrdinalIgnoreCase))
            {
                string id = path.Substring("/api/decks/blob/".Length);
                string mime = GetQueryParam(query, "mime");
                if (string.IsNullOrEmpty(mime)) mime = "application/octet-stream";
                HandleBinaryOrMetaRoute(stream, method, DecksDir, id, ".bin", mime, req);
                return;
            }
            if (path.StartsWith("/api/decks/", StringComparison.OrdinalIgnoreCase) && method == "DELETE")
            {
                string id = path.Substring("/api/decks/".Length);
                if (!SafeKeyRegex.IsMatch(id))
                {
                    WriteJson(stream, "400 Bad Request", "{\"ok\":false}");
                    return;
                }
                lock (_diskLock)
                {
                    string m = Path.Combine(DecksDir, id + ".meta.json");
                    string b = Path.Combine(DecksDir, id + ".bin");
                    SafeDeleteFile(m);
                    SafeDeleteFile(b);
                }
                WriteJson(stream, "200 OK", "{\"ok\":true}");
                return;
            }

            // 4. Videos & Images Store on Disk (/api/media, /api/media/meta/<id>, /api/media/blob/<id>)
            if (path == "/api/media" && method == "GET")
            {
                WriteJson(stream, "200 OK", BuildDirectoryMetaArrayJson(MediaDir));
                return;
            }
            if (path.StartsWith("/api/media/meta/", StringComparison.OrdinalIgnoreCase))
            {
                string id = path.Substring("/api/media/meta/".Length);
                HandleBinaryOrMetaRoute(stream, method, MediaDir, id, ".meta.json", "application/json; charset=utf-8", req);
                return;
            }
            if (path.StartsWith("/api/media/blob/", StringComparison.OrdinalIgnoreCase))
            {
                string id = path.Substring("/api/media/blob/".Length);
                string mime = GetQueryParam(query, "mime");
                if (string.IsNullOrEmpty(mime)) mime = "application/octet-stream";
                HandleBinaryOrMetaRoute(stream, method, MediaDir, id, ".bin", mime, req);
                return;
            }
            if (path.StartsWith("/api/media/", StringComparison.OrdinalIgnoreCase) && method == "DELETE")
            {
                string id = path.Substring("/api/media/".Length);
                if (!SafeKeyRegex.IsMatch(id))
                {
                    WriteJson(stream, "400 Bad Request", "{\"ok\":false}");
                    return;
                }
                lock (_diskLock)
                {
                    string m = Path.Combine(MediaDir, id + ".meta.json");
                    string b = Path.Combine(MediaDir, id + ".bin");
                    SafeDeleteFile(m);
                    SafeDeleteFile(b);
                }
                WriteJson(stream, "200 OK", "{\"ok\":true}");
                return;
            }

            // 4b. Automatic Rolling Safety Backups (/api/backups, /api/backups/restore/<id>)
            if (path == "/api/backups" && method == "GET")
            {
                WriteJson(stream, "200 OK", BuildBackupsListJson());
                return;
            }
            if (path.StartsWith("/api/backups/restore/", StringComparison.OrdinalIgnoreCase) && method == "POST")
            {
                string backupId = path.Substring("/api/backups/restore/".Length);
                if (!SafeBackupIdRegex.IsMatch(backupId))
                {
                    WriteJson(stream, "400 Bad Request", "{\"ok\":false,\"reason\":\"invalid-backup-id\"}");
                    return;
                }
                string backupPath = Path.Combine(BackupsDir, backupId + ".json");
                string targetKey = backupId.StartsWith("songbook_", StringComparison.OrdinalIgnoreCase) ? "songbook" : "content";
                string targetPath = Path.Combine(KvDir, targetKey + ".json");
                lock (_diskLock)
                {
                    if (!File.Exists(backupPath))
                    {
                        WriteJson(stream, "404 Not Found", "{\"ok\":false,\"reason\":\"not-found\"}");
                        return;
                    }
                    byte[] restoreBytes = File.ReadAllBytes(backupPath);
                    if (File.Exists(targetPath))
                    {
                        CreateRollingBackup(targetKey, targetPath, true);
                    }
                    string tmp = targetPath + ".tmp";
                    File.WriteAllBytes(tmp, restoreBytes);
                    AtomicReplaceFile(tmp, targetPath);
                }
                WriteJson(stream, "200 OK", "{\"ok\":true,\"key\":\"" + targetKey + "\"}");
                return;
            }

            // 4c. Atomic Save-All Endpoint (/api/save-all) — persists songbook, content, prefs, state & meta together
            if (path == "/api/save-all" && (method == "POST" || method == "PUT"))
            {
                try
                {
                    byte[] rawBytes = (req.TempBodyFile != null && File.Exists(req.TempBodyFile))
                        ? File.ReadAllBytes(req.TempBodyFile)
                        : (req.Body ?? new byte[0]);
                    string jsonText = Encoding.UTF8.GetString(rawBytes);
                    Dictionary<string, string> props = ExtractTopLevelJsonProperties(jsonText);
                    string[] allowedKeys = { "songbook", "content", "lyrics_prefs", "stage_state", "save_meta" };
                    int savedKeys = 0;

                    lock (_diskLock)
                    {
                        foreach (string k in allowedKeys)
                        {
                            string rawVal;
                            if (!props.TryGetValue(k, out rawVal) || string.IsNullOrEmpty(rawVal)) continue;
                            string filePath = Path.Combine(KvDir, k + ".json");
                            if ((k == "songbook" || k == "content") && File.Exists(filePath))
                            {
                                CreateRollingBackup(k, filePath, true);
                            }
                            string tmp = filePath + ".tmp";
                            File.WriteAllBytes(tmp, Encoding.UTF8.GetBytes(rawVal));
                            AtomicReplaceFile(tmp, filePath);
                            savedKeys++;
                        }
                    }

                    if (savedKeys > 0)
                    {
                        NotifyDataSaved();
                    }
                    string savedAtStr = DateTime.Now.ToString("HH:mm:ss");
                    WriteJson(
                        stream,
                        "200 OK",
                        "{\"ok\":true,\"savedKeys\":" + savedKeys + ",\"savedAt\":\"" + JsonEscape(savedAtStr) + "\",\"dataDir\":\"" + JsonEscape(DataRoot) + "\"}"
                    );
                }
                catch (Exception ex)
                {
                    Program.LogSafeError("SaveAll", ex);
                    WriteJson(stream, "500 Internal Server Error", "{\"ok\":false,\"reason\":\"save-failed\"}");
                }
                return;
            }

            // 4d. Launcher <-> Console Save-on-Exit Coordination
            if (path == "/api/console-cmd" && method == "GET")
            {
                string id;
                string action;
                lock (_cmdLock)
                {
                    id = _pendingCmdId;
                    action = _pendingCmdAction;
                }
                WriteJson(stream, "200 OK", "{\"id\":\"" + JsonEscape(id) + "\",\"action\":\"" + JsonEscape(action) + "\"}");
                return;
            }

            if (path == "/api/console-cmd-ack" && method == "POST")
            {
                lock (_cmdLock)
                {
                    _pendingCmdId = "";
                    _pendingCmdAction = "";
                    _cmdAckEvent.Set();
                }
                WriteJson(stream, "200 OK", "{\"ok\":true}");
                return;
            }

            if (path == "/api/exit-app" && method == "POST")
            {
                Action<bool> handler = OnExitAppRequested;
                if (handler != null)
                {
                    string bodyText = Encoding.UTF8.GetString(req.Body ?? new byte[0]);
                    bool saveConfirmed = bodyText.IndexOf("false", StringComparison.OrdinalIgnoreCase) < 0;
                    WriteJson(stream, "200 OK", "{\"ok\":true}");
                    ThreadPool.QueueUserWorkItem(_ =>
                    {
                        Thread.Sleep(120);
                        try { handler(saveConfirmed); }
                        catch (Exception ex) { Program.LogSafeError("ExitApp", ex); }
                    });
                }
                else
                {
                    WriteJson(stream, "503 Service Unavailable", "{\"ok\":false}");
                }
                return;
            }

            // 5. PowerPoint 1080p Converter
            if (path == "/api/convert-ppt" && method == "POST")
            {
                byte[] jsonResp = HandleConvertPowerPoint(req.Body, query);
                WriteResponse(stream, "200 OK", "application/json; charset=utf-8", jsonResp);
                return;
            }

            // 6. Launch / Focus Automatic Fullscreen External LED Wall Screen
            if (path == "/api/launch-stage" && method == "POST")
            {
                Action handler = OnLaunchStageRequested;
                if (handler != null)
                {
                    ThreadPool.QueueUserWorkItem(_ =>
                    {
                        try { handler(); }
                        catch (Exception ex) { Program.LogSafeError("LaunchStage", ex); }
                    });
                    WriteJson(stream, "200 OK", "{\"ok\":true}");
                }
                else
                {
                    WriteJson(stream, "503 Service Unavailable", "{\"ok\":false}");
                }
                return;
            }

            // 7. Close External LED Wall Screen Immediately
            if (path == "/api/close-stage" && method == "POST")
            {
                Action handler = OnCloseStageRequested;
                if (handler != null)
                {
                    ThreadPool.QueueUserWorkItem(_ =>
                    {
                        try { handler(); }
                        catch (Exception ex) { Program.LogSafeError("CloseStage", ex); }
                    });
                    WriteJson(stream, "200 OK", "{\"ok\":true}");
                }
                else
                {
                    WriteJson(stream, "503 Service Unavailable", "{\"ok\":false}");
                }
                return;
            }

            WriteJson(stream, "404 Not Found", "{\"ok\":false,\"reason\":\"not-found\"}");
        }

        private void NotifyDataSaved()
        {
            DateTime now = DateTime.Now;
            LastSavedLocalTime = now;
            Action<DateTime> cb = OnDataSaved;
            if (cb != null)
            {
                ThreadPool.QueueUserWorkItem(_ =>
                {
                    try { cb(now); } catch { }
                });
            }
        }

        public bool RequestConsoleSaveAndWait(int timeoutMs)
        {
            string cmdId = Guid.NewGuid().ToString("N");
            lock (_cmdLock)
            {
                _pendingCmdId = cmdId;
                _pendingCmdAction = "save_and_exit";
                _cmdAckEvent.Reset();
            }
            bool acked = _cmdAckEvent.Wait(timeoutMs);
            lock (_cmdLock)
            {
                if (_pendingCmdId == cmdId)
                {
                    _pendingCmdId = "";
                    _pendingCmdAction = "";
                }
            }
            return acked;
        }

        public void CreateManualSnapshotBackup()
        {
            lock (_diskLock)
            {
                string[] keys = { "songbook", "content" };
                foreach (string k in keys)
                {
                    string filePath = Path.Combine(KvDir, k + ".json");
                    if (File.Exists(filePath))
                    {
                        CreateRollingBackup(k, filePath, true);
                    }
                }
            }
            NotifyDataSaved();
        }

        private static Dictionary<string, string> ExtractTopLevelJsonProperties(string json)
        {
            var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (string.IsNullOrEmpty(json)) return result;

            int i = 0;
            int n = json.Length;
            while (i < n && char.IsWhiteSpace(json[i])) i++;
            if (i >= n || json[i] != '{') return result;
            i++;

            while (i < n)
            {
                while (i < n && (char.IsWhiteSpace(json[i]) || json[i] == ',')) i++;
                if (i >= n || json[i] == '}') break;
                if (json[i] != '"') break;

                string key = ReadJsonString(json, ref i);
                while (i < n && char.IsWhiteSpace(json[i])) i++;
                if (i >= n || json[i] != ':') break;
                i++;
                while (i < n && char.IsWhiteSpace(json[i])) i++;
                if (i >= n) break;

                int valStart = i;
                SkipJsonValue(json, ref i);
                if (i > valStart && !string.IsNullOrEmpty(key))
                {
                    result[key] = json.Substring(valStart, i - valStart).Trim();
                }
            }
            return result;
        }

        private static string ReadJsonString(string s, ref int i)
        {
            var sb = new StringBuilder();
            if (i >= s.Length || s[i] != '"') return "";
            i++;
            while (i < s.Length)
            {
                char c = s[i++];
                if (c == '"') break;
                if (c == '\\' && i < s.Length)
                {
                    char esc = s[i++];
                    if (esc == '"' || esc == '\\' || esc == '/') sb.Append(esc);
                    else if (esc == 'n') sb.Append('\n');
                    else if (esc == 'r') sb.Append('\r');
                    else if (esc == 't') sb.Append('\t');
                    else sb.Append(esc);
                }
                else
                {
                    sb.Append(c);
                }
            }
            return sb.ToString();
        }

        private static void SkipJsonValue(string s, ref int i)
        {
            int n = s.Length;
            if (i >= n) return;
            char c = s[i];
            if (c == '"')
            {
                i++;
                while (i < n)
                {
                    char ch = s[i++];
                    if (ch == '\\') { if (i < n) i++; }
                    else if (ch == '"') break;
                }
                return;
            }
            if (c == '{' || c == '[')
            {
                int depth = 0;
                bool inStr = false;
                while (i < n)
                {
                    char ch = s[i++];
                    if (inStr)
                    {
                        if (ch == '\\') { if (i < n) i++; }
                        else if (ch == '"') inStr = false;
                    }
                    else
                    {
                        if (ch == '"') inStr = true;
                        else if (ch == '{' || ch == '[') depth++;
                        else if (ch == '}' || ch == ']')
                        {
                            depth--;
                            if (depth <= 0) break;
                        }
                    }
                }
                return;
            }
            while (i < n && s[i] != ',' && s[i] != '}' && s[i] != ']' && !char.IsWhiteSpace(s[i]))
            {
                i++;
            }
        }

        private string BuildDirectoryMetaArrayJson(string dir)
        {
            var sb = new StringBuilder();
            sb.Append('[');
            lock (_diskLock)
            {
                if (Directory.Exists(dir))
                {
                    string[] files = Directory.GetFiles(dir, "*.meta.json");
                    bool first = true;
                    foreach (string f in files)
                    {
                        try
                        {
                            string txt = File.ReadAllText(f, Encoding.UTF8).Trim();
                            if (string.IsNullOrEmpty(txt)) continue;
                            if (!first) sb.Append(',');
                            sb.Append(txt);
                            first = false;
                        }
                        catch { }
                    }
                }
            }
            sb.Append(']');
            return sb.ToString();
        }

        private void HandleBinaryOrMetaRoute(
            NetworkStream stream,
            string method,
            string dir,
            string id,
            string suffix,
            string contentType,
            HttpRequestData req)
        {
            if (!SafeKeyRegex.IsMatch(id))
            {
                WriteJson(stream, "400 Bad Request", "{\"ok\":false,\"reason\":\"invalid-id\"}");
                return;
            }

            string filePath = Path.Combine(dir, id + suffix);

            if (method == "POST" || method == "PUT")
            {
                lock (_diskLock)
                {
                    string tmp = filePath + ".tmp";
                    if (req.TempBodyFile != null && File.Exists(req.TempBodyFile))
                    {
                        SafeDeleteFile(tmp);
                        File.Move(req.TempBodyFile, tmp);
                        req.TempBodyFile = null;
                    }
                    else
                    {
                        File.WriteAllBytes(tmp, req.Body ?? new byte[0]);
                    }
                    AtomicReplaceFile(tmp, filePath);
                }
                WriteJson(stream, "200 OK", "{\"ok\":true}");
                return;
            }

            if (method == "GET" || method == "HEAD")
            {
                if (!File.Exists(filePath))
                {
                    WriteJson(stream, "404 Not Found", "{\"ok\":false}");
                    return;
                }
                bool isBinaryBlob = string.Equals(suffix, ".bin", StringComparison.OrdinalIgnoreCase);
                StreamFileWithRangeSupport(stream, filePath, contentType, req.Range, method == "HEAD", isBinaryBlob);
                return;
            }

            WriteJson(stream, "405 Method Not Allowed", "{\"ok\":false}");
        }

        private void StreamFileWithRangeSupport(NetworkStream stream, string filePath, string contentType, string rangeHeader, bool headOnly, bool allowCache)
        {
            var fi = new FileInfo(filePath);
            long totalLen = fi.Length;
            long start = 0;
            long end = totalLen - 1;
            bool isPartial = false;
            const long maxOpenRangeChunk = 2L * 1024 * 1024; // 2 MB cap per open-ended range keeps seeking instant & prevents thread starvation

            if (!string.IsNullOrEmpty(rangeHeader) && rangeHeader.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase) && totalLen > 0)
            {
                string spec = rangeHeader.Substring(6).Split(',')[0].Trim();
                string[] parts = spec.Split('-');
                long parsedStart;
                long parsedEnd;
                if (parts.Length == 2 && long.TryParse(parts[0], out parsedStart))
                {
                    start = Math.Max(0, Math.Min(totalLen - 1, parsedStart));
                    if (!string.IsNullOrEmpty(parts[1]) && long.TryParse(parts[1], out parsedEnd))
                    {
                        end = Math.Max(start, Math.Min(totalLen - 1, parsedEnd));
                    }
                    else
                    {
                        end = Math.Min(totalLen - 1, start + maxOpenRangeChunk - 1);
                    }
                    isPartial = true;
                }
            }

            long length = totalLen > 0 ? Math.Max(0, end - start + 1) : 0;
            string status = isPartial ? "206 Partial Content" : "200 OK";
            var sb = new StringBuilder();
            sb.Append("HTTP/1.1 ").Append(status).Append("\r\n");
            sb.Append("Content-Type: ").Append(contentType).Append("\r\n");
            sb.Append("Content-Length: ").Append(length).Append("\r\n");
            sb.Append("Accept-Ranges: bytes\r\n");
            if (isPartial)
            {
                sb.Append("Content-Range: bytes ").Append(start).Append('-').Append(end).Append('/').Append(totalLen).Append("\r\n");
            }
            sb.Append("X-Content-Type-Options: nosniff\r\n");
            sb.Append("X-Frame-Options: SAMEORIGIN\r\n");
            sb.Append("Referrer-Policy: no-referrer\r\n");
            sb.Append(allowCache ? "Cache-Control: private, max-age=3600\r\n" : "Cache-Control: no-store\r\n");
            sb.Append("Connection: close\r\n\r\n");

            byte[] headerBytes = Encoding.ASCII.GetBytes(sb.ToString());
            stream.Write(headerBytes, 0, headerBytes.Length);
            if (headOnly || length <= 0)
            {
                stream.Flush();
                return;
            }

            using (var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 262144, FileOptions.SequentialScan))
            {
                fs.Seek(start, SeekOrigin.Begin);
                byte[] buffer = new byte[131072];
                long remaining = length;
                while (remaining > 0)
                {
                    int toRead = (int)Math.Min(buffer.Length, remaining);
                    int read = fs.Read(buffer, 0, toRead);
                    if (read <= 0) break;
                    stream.Write(buffer, 0, read);
                    remaining -= read;
                }
            }
            stream.Flush();
        }

        private void CreateRollingBackup(string key, string sourceFile, bool force)
        {
            try
            {
                DateTime nowUtc = DateTime.UtcNow;
                DateTime lastUtc;
                if (!force && _lastBackupUtc.TryGetValue(key, out lastUtc) && (nowUtc - lastUtc).TotalSeconds < 12)
                {
                    return;
                }
                Directory.CreateDirectory(BackupsDir);
                DateTime ts = DateTime.Now;
                string stamp = ts.ToString("yyyyMMdd_HHmmss_fff");
                string dest = Path.Combine(BackupsDir, key + "_" + stamp + ".json");
                while (File.Exists(dest))
                {
                    ts = ts.AddMilliseconds(1);
                    stamp = ts.ToString("yyyyMMdd_HHmmss_fff");
                    dest = Path.Combine(BackupsDir, key + "_" + stamp + ".json");
                }
                File.Copy(sourceFile, dest, false);
                _lastBackupUtc[key] = nowUtc;

                // Keep the newest 12 rolling snapshots across all keys
                var all = new List<FileInfo>();
                foreach (string f in Directory.GetFiles(BackupsDir, "*.json"))
                {
                    all.Add(new FileInfo(f));
                }
                all.Sort((a, b) => b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc));
                for (int i = 12; i < all.Count; i++)
                {
                    SafeDeleteFile(all[i].FullName);
                }
            }
            catch { }
        }

        private string BuildBackupsListJson()
        {
            var sb = new StringBuilder();
            sb.Append('[');
            lock (_diskLock)
            {
                if (Directory.Exists(BackupsDir))
                {
                    var files = new List<FileInfo>();
                    foreach (string f in Directory.GetFiles(BackupsDir, "*.json"))
                    {
                        string id = Path.GetFileNameWithoutExtension(f);
                        if (SafeBackupIdRegex.IsMatch(id)) files.Add(new FileInfo(f));
                    }
                    files.Sort((a, b) => b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc));
                    for (int i = 0; i < files.Count; i++)
                    {
                        var fi = files[i];
                        string id = Path.GetFileNameWithoutExtension(fi.Name);
                        string key = id.StartsWith("songbook_", StringComparison.OrdinalIgnoreCase) ? "songbook" : "content";
                        string label = key == "songbook" ? "Worship Songbook" : "Edited Stage Texts";
                        string timeText = fi.LastWriteTime.ToString("MMM dd, yyyy HH:mm:ss");
                        if (i > 0) sb.Append(',');
                        sb.Append("{\"id\":\"").Append(JsonEscape(id))
                          .Append("\",\"key\":\"").Append(key)
                          .Append("\",\"label\":\"").Append(label)
                          .Append("\",\"time\":\"").Append(JsonEscape(timeText))
                          .Append("\",\"size\":").Append(fi.Length).Append('}');
                    }
                }
            }
            sb.Append(']');
            return sb.ToString();
        }

        private static void SafeDeleteFile(string path)
        {
            for (int attempt = 0; attempt < 4; attempt++)
            {
                try
                {
                    if (!File.Exists(path)) return;
                    File.Delete(path);
                    return;
                }
                catch
                {
                    Thread.Sleep(60);
                }
            }
        }

        private static string GetQueryParam(string query, string key)
        {
            if (string.IsNullOrEmpty(query)) return "";
            foreach (string part in query.Split('&'))
            {
                int eq = part.IndexOf('=');
                if (eq > 0 && string.Equals(part.Substring(0, eq), key, StringComparison.OrdinalIgnoreCase))
                {
                    return Uri.UnescapeDataString(part.Substring(eq + 1));
                }
            }
            return "";
        }

        private static string JsonEscape(string s)
        {
            return (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        private sealed class HttpRequestData
        {
            public string Method;
            public string Path;
            public string Origin;
            public string SecFetchSite;
            public string Range;
            public byte[] Body;
            public string TempBodyFile;
            public bool PayloadTooLarge;
        }

        private HttpRequestData ReadHttpRequest(NetworkStream stream)
        {
            byte[] allSoFar;
            int headerEnd = -1;
            byte[] buf = new byte[8192];

            using (var headerMs = new MemoryStream(4096))
            {
                while (headerMs.Length < 32768)
                {
                    int read = stream.Read(buf, 0, buf.Length);
                    if (read <= 0) break;
                    headerMs.Write(buf, 0, read);
                    headerEnd = FindHeaderEnd(headerMs.GetBuffer(), (int)headerMs.Length);
                    if (headerEnd >= 0) break;
                }
                if (headerEnd < 0) return null;
                allSoFar = headerMs.ToArray();
            }

            string headerText = Encoding.ASCII.GetString(allSoFar, 0, headerEnd);
            string[] lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
            if (lines.Length == 0) return null;

            string[] reqParts = lines[0].Split(' ');
            if (reqParts.Length < 2) return null;

            long contentLength = 0;
            string origin = "";
            string secFetchSite = "";
            string range = "";
            for (int i = 1; i < lines.Length; i++)
            {
                if (lines[i].StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                {
                    long.TryParse(lines[i].Substring(15).Trim(), out contentLength);
                }
                else if (lines[i].StartsWith("Origin:", StringComparison.OrdinalIgnoreCase))
                {
                    origin = lines[i].Substring(7).Trim();
                }
                else if (lines[i].StartsWith("Sec-Fetch-Site:", StringComparison.OrdinalIgnoreCase))
                {
                    secFetchSite = lines[i].Substring(15).Trim();
                }
                else if (lines[i].StartsWith("Range:", StringComparison.OrdinalIgnoreCase))
                {
                    range = lines[i].Substring(6).Trim();
                }
            }

            byte[] body = new byte[0];
            string tempFile = null;
            const long maxUpload = 1100L * 1024 * 1024; // Up to 1.1 GB for HD/4K camp videos

            if (contentLength > maxUpload)
            {
                return new HttpRequestData
                {
                    Method = reqParts[0],
                    Path = reqParts[1],
                    Origin = origin,
                    SecFetchSite = secFetchSite,
                    Range = range,
                    Body = body,
                    PayloadTooLarge = true
                };
            }

            if (contentLength > 0)
            {
                int bodyStart = headerEnd + 4;
                int extraBytes = allSoFar.Length - bodyStart;
                stream.ReadTimeout = 300000;

                // Stream large uploads (> 4 MB) straight to disk so RAM stays ultra-low even at 1 GB
                if (contentLength > 4 * 1024 * 1024 && !reqParts[1].StartsWith("/api/convert-ppt", StringComparison.OrdinalIgnoreCase))
                {
                    tempFile = Path.Combine(DataRoot, ".upload_" + Guid.NewGuid().ToString("N") + ".tmp");
                    try
                    {
                        using (var fs = new FileStream(tempFile, FileMode.Create, FileAccess.Write, FileShare.None, 262144))
                        {
                            long written = 0;
                            if (extraBytes > 0)
                            {
                                int take = (int)Math.Min(extraBytes, contentLength);
                                fs.Write(allSoFar, bodyStart, take);
                                written += take;
                            }
                            byte[] chunk = new byte[262144];
                            while (written < contentLength)
                            {
                                int toRead = (int)Math.Min(chunk.Length, contentLength - written);
                                int read = stream.Read(chunk, 0, toRead);
                                if (read <= 0) break;
                                fs.Write(chunk, 0, read);
                                written += read;
                            }
                        }
                    }
                    catch
                    {
                        SafeDeleteFile(tempFile);
                        throw;
                    }
                }
                else
                {
                    using (var bodyMs = new MemoryStream((int)contentLength))
                    {
                        if (extraBytes > 0)
                        {
                            bodyMs.Write(allSoFar, bodyStart, (int)Math.Min(extraBytes, contentLength));
                        }
                        while (bodyMs.Length < contentLength)
                        {
                            int toRead = (int)Math.Min(buf.Length, contentLength - bodyMs.Length);
                            int read = stream.Read(buf, 0, toRead);
                            if (read <= 0) break;
                            bodyMs.Write(buf, 0, read);
                        }
                        body = bodyMs.ToArray();
                    }
                }
            }

            return new HttpRequestData
            {
                Method = reqParts[0],
                Path = reqParts[1],
                Origin = origin,
                SecFetchSite = secFetchSite,
                Range = range,
                Body = body,
                TempBodyFile = tempFile
            };
        }

        private static int FindHeaderEnd(byte[] data, int length)
        {
            for (int i = 0; i <= length - 4; i++)
            {
                if (data[i] == 13 && data[i + 1] == 10 && data[i + 2] == 13 && data[i + 3] == 10)
                {
                    return i;
                }
            }
            return -1;
        }

        private static byte[] HandleConvertPowerPoint(byte[] fileBytes, string query)
        {
            if (fileBytes == null || fileBytes.Length == 0)
            {
                return Encoding.UTF8.GetBytes("{\"ok\":false,\"reason\":\"empty-file\"}");
            }

            Type pptType = Type.GetTypeFromProgID("PowerPoint.Application");
            if (pptType == null)
            {
                return Encoding.UTF8.GetBytes("{\"ok\":false,\"reason\":\"no-powerpoint\"}");
            }

            string ext = query.ToLowerInvariant().Contains(".ppt") && !query.ToLowerInvariant().Contains(".pptx")
                ? ".ppt"
                : ".pptx";

            string workDir = Path.Combine(Path.GetTempPath(), "YI2026_PPT_" + Guid.NewGuid().ToString("N"));
            string inputFile = Path.Combine(workDir, "deck" + ext);
            string outDir = Path.Combine(workDir, "slides");
            Directory.CreateDirectory(outDir);

            object pptApp = null;
            object presentations = null;
            object pres = null;

            try
            {
                File.WriteAllBytes(inputFile, fileBytes);
                pptApp = Activator.CreateInstance(pptType);
                presentations = pptType.InvokeMember("Presentations", BindingFlags.GetProperty, null, pptApp, null);

                pres = presentations.GetType().InvokeMember(
                    "Open",
                    BindingFlags.InvokeMethod,
                    null,
                    presentations,
                    new object[] { inputFile, -1, 0, 0 }
                );

                pres.GetType().InvokeMember(
                    "Export",
                    BindingFlags.InvokeMethod,
                    null,
                    pres,
                    new object[] { outDir, "PNG", 1920, 1080 }
                );

                string[] pngFiles = Directory.GetFiles(outDir, "*.PNG");
                Array.Sort(pngFiles, (a, b) => ExtractSlideNumber(a).CompareTo(ExtractSlideNumber(b)));

                var sb = new StringBuilder();
                sb.Append("{\"ok\":true,\"slides\":[");
                for (int i = 0; i < pngFiles.Length; i++)
                {
                    if (i > 0) sb.Append(',');
                    string b64 = Convert.ToBase64String(File.ReadAllBytes(pngFiles[i]));
                    sb.Append("\"data:image/png;base64,").Append(b64).Append("\"");
                }
                sb.Append("]}");
                return Encoding.UTF8.GetBytes(sb.ToString());
            }
            catch
            {
                return Encoding.UTF8.GetBytes("{\"ok\":false,\"reason\":\"convert-failed\"}");
            }
            finally
            {
                try { if (pres != null) pres.GetType().InvokeMember("Close", BindingFlags.InvokeMethod, null, pres, null); } catch { }
                try { if (pptApp != null) pptApp.GetType().InvokeMember("Quit", BindingFlags.InvokeMethod, null, pptApp, null); } catch { }
                try { if (pres != null) Marshal.FinalReleaseComObject(pres); } catch { }
                try { if (presentations != null) Marshal.FinalReleaseComObject(presentations); } catch { }
                try { if (pptApp != null) Marshal.FinalReleaseComObject(pptApp); } catch { }
                try { if (Directory.Exists(workDir)) Directory.Delete(workDir, true); } catch { }
            }
        }

        private static int ExtractSlideNumber(string path)
        {
            string name = Path.GetFileNameWithoutExtension(path);
            var digits = new StringBuilder();
            foreach (char c in name)
            {
                if (char.IsDigit(c)) digits.Append(c);
            }
            int num;
            return int.TryParse(digits.ToString(), out num) ? num : 0;
        }

        private static void WriteJson(NetworkStream stream, string status, string json)
        {
            WriteResponse(stream, status, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
        }

        private static void WriteResponse(NetworkStream stream, string status, string contentType, byte[] body, bool headOnly = false)
        {
            byte[] safeBody = body ?? new byte[0];
            string header =
                "HTTP/1.1 " + status + "\r\n" +
                "Content-Type: " + contentType + "\r\n" +
                "Content-Length: " + safeBody.Length + "\r\n" +
                "X-Content-Type-Options: nosniff\r\n" +
                "X-Frame-Options: SAMEORIGIN\r\n" +
                "Referrer-Policy: no-referrer\r\n" +
                "Permissions-Policy: camera=(), microphone=(), geolocation=()\r\n" +
                "Cache-Control: no-store\r\n" +
                "Connection: close\r\n\r\n";
            byte[] headerBytes = Encoding.ASCII.GetBytes(header);
            stream.Write(headerBytes, 0, headerBytes.Length);
            if (!headOnly && safeBody.Length > 0)
            {
                int offset = 0;
                const int chunkSize = 65536;
                while (offset < safeBody.Length)
                {
                    int toWrite = Math.Min(chunkSize, safeBody.Length - offset);
                    stream.Write(safeBody, offset, toWrite);
                    offset += toWrite;
                }
            }
            stream.Flush();
        }

        public void Dispose()
        {
            _running = false;
            try { _listener.Stop(); } catch { }
        }
    }

    sealed class LauncherForm : Form
    {
        private readonly EmbeddedHttpServer _server;
        private readonly string _profileDir;
        private readonly string _browserExe;
        private readonly object _stageLaunchLock = new object();

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll", EntryPoint = "GetWindowLong")]
        private static extern int GetWindowLong32(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")]
        private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

        private static long GetWindowStyle(IntPtr hWnd)
        {
            return IntPtr.Size == 8
                ? GetWindowLongPtr64(hWnd, -16).ToInt64()
                : GetWindowLong32(hWnd, -16);
        }

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern uint SetThreadExecutionState(uint esFlags);

        private const uint ES_CONTINUOUS = 0x80000000;
        private const uint ES_SYSTEM_REQUIRED = 0x00000001;
        private const uint ES_DISPLAY_REQUIRED = 0x00000002;

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct INPUT
        {
            public uint type;
            public INPUTUNION u;
        }

        [StructLayout(LayoutKind.Explicit)]
        private struct INPUTUNION
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }

        private const int SW_RESTORE = 9;
        private const uint SWP_SHOWWINDOW = 0x0040;
        private const long WS_CAPTION = 0x00C00000L;
        private const long WS_THICKFRAME = 0x00040000L;
        private const uint INPUT_KEYBOARD = 1;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const ushort VK_F11 = 0x7A;
        private const uint WM_CLOSE = 0x0010;

        private Label _statusLabel;
        private volatile bool _skipExitPrompt;

        public LauncherForm()
        {
            _server = new EmbeddedHttpServer();
            _server.OnLaunchStageRequested = OpenStageScreen;
            _server.OnCloseStageRequested = CloseStageScreen;
            _server.OnExitAppRequested = HandleConsoleExitRequested;
            _server.OnDataSaved = HandleServerDataSaved;
            _profileDir = Path.Combine(_server.DataRoot, "browser-profile");
            Directory.CreateDirectory(_profileDir);
            _browserExe = FindChromiumBrowser();

            // Keep Windows awake & prevent Monitor 2 LED Wall from sleeping/dimming across 3-day camp
            try { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED); } catch { }

            BuildUI();
            this.Shown += OnFirstShown;
            this.FormClosing += OnClosing;
        }

        private void HandleServerDataSaved(DateTime savedAt)
        {
            try
            {
                if (IsDisposed || !IsHandleCreated) return;
                BeginInvoke((Action)(() =>
                {
                    if (_statusLabel != null && !IsDisposed)
                    {
                        _statusLabel.Text = "●  Offline Engine Ready (" + _server.BaseUrl + ")  •  Saved " + savedAt.ToString("h:mm:ss tt");
                        _statusLabel.ForeColor = Color.FromArgb(118, 240, 174);
                    }
                }));
            }
            catch { }
        }

        private void HandleConsoleExitRequested(bool saveConfirmed)
        {
            try
            {
                if (IsDisposed || !IsHandleCreated) return;
                BeginInvoke((Action)(() =>
                {
                    _skipExitPrompt = true;
                    Close();
                }));
            }
            catch { }
        }

        private void BuildUI()
        {
            Text = "Youth Ignite 2026 - LED Wall Offline Software";
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(510, 418);
            BackColor = Color.FromArgb(7, 10, 15);
            ForeColor = Color.White;

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { }

            var topAccent = new Panel
            {
                Dock = DockStyle.Top,
                Height = 4
            };
            topAccent.Paint += (s, e) =>
            {
                using (var brush = new LinearGradientBrush(
                    topAccent.ClientRectangle,
                    Color.FromArgb(255, 107, 26),
                    Color.FromArgb(8, 196, 232),
                    0f))
                {
                    e.Graphics.FillRectangle(brush, topAccent.ClientRectangle);
                }
            };
            Controls.Add(topAccent);

            Controls.Add(new Label
            {
                Text = "YOUTH IGNITE 2026  •  OFFLINE EDITION v2.7 (STABLE)",
                Font = new Font("Segoe UI", 8.5f, FontStyle.Bold),
                ForeColor = Color.FromArgb(112, 232, 255),
                Location = new Point(26, 22),
                AutoSize = true
            });

            Controls.Add(new Label
            {
                Text = "UNSTOPPABLE LED WALL CONTROLLER",
                Font = new Font("Segoe UI", 15f, FontStyle.Bold),
                ForeColor = Color.White,
                Location = new Point(24, 42),
                AutoSize = true
            });

            _statusLabel = new Label
            {
                Text = "●  Offline Engine Ready (" + _server.BaseUrl + ")  •  Disk Save Active",
                Font = new Font("Segoe UI", 8.5f, FontStyle.Bold),
                ForeColor = Color.FromArgb(255, 160, 96),
                Location = new Point(26, 78),
                AutoSize = true
            };
            Controls.Add(_statusLabel);

            int screenCount = Screen.AllScreens.Length;
            Controls.Add(new Label
            {
                Text = screenCount > 1
                    ? "Detected " + screenCount + " Displays: LED Wall button auto-opens on Monitor 2 Fullscreen."
                    : "1 Display detected: Connect your LED Wall (Extend mode) or test on this screen.",
                Font = new Font("Segoe UI", 8.5f, FontStyle.Regular),
                ForeColor = Color.FromArgb(182, 196, 214),
                Location = new Point(26, 102),
                Size = new Size(458, 22)
            });

            Controls.Add(new Label
            {
                Text = "Saved Data Folder: " + _server.DataRoot,
                Font = new Font("Segoe UI", 8f, FontStyle.Regular),
                ForeColor = Color.FromArgb(120, 215, 240),
                Location = new Point(26, 126),
                Size = new Size(458, 30)
            });

            var btnConsole = CreateStyledButton(
                "OPEN MEDIA BOOTH CONTROL CONSOLE",
                new Point(26, 164),
                new Size(458, 46),
                Color.FromArgb(255, 107, 26),
                Color.White
            );
            btnConsole.Click += (s, e) => OpenControlConsole();
            Controls.Add(btnConsole);

            var btnStage = CreateStyledButton(
                screenCount > 1
                    ? "LAUNCH LED WALL SCREEN (MONITOR 2 FULLSCREEN)"
                    : "LAUNCH LED WALL SCREEN (FULLSCREEN)",
                new Point(26, 220),
                new Size(458, 46),
                Color.FromArgb(14, 34, 48),
                Color.FromArgb(112, 232, 255)
            );
            btnStage.FlatAppearance.BorderSize = 1;
            btnStage.FlatAppearance.BorderColor = Color.FromArgb(8, 196, 232);
            btnStage.Click += (s, e) => OpenStageScreen();
            Controls.Add(btnStage);

            var btnOpenData = CreateStyledButton(
                "OPEN SAVED DATA FOLDER (LYRICS, SLIDES & VIDEOS)",
                new Point(26, 276),
                new Size(458, 36),
                Color.FromArgb(18, 24, 34),
                Color.FromArgb(215, 226, 240)
            );
            btnOpenData.Font = new Font("Segoe UI", 8.5f, FontStyle.Bold);
            btnOpenData.FlatAppearance.BorderSize = 1;
            btnOpenData.FlatAppearance.BorderColor = Color.FromArgb(55, 68, 86);
            btnOpenData.Click += (s, e) => LaunchProcess("explorer.exe", "\"" + _server.DataRoot + "\"");
            Controls.Add(btnOpenData);

            Controls.Add(new Label
            {
                Text = "Use Save & Exit below (or inside the Console) to save all lyrics, texts & settings.",
                Font = new Font("Segoe UI", 8f, FontStyle.Regular),
                ForeColor = Color.FromArgb(132, 146, 166),
                Location = new Point(26, 324),
                Size = new Size(458, 22)
            });

            var btnExit = CreateStyledButton(
                "SAVE & EXIT SOFTWARE",
                new Point(26, 354),
                new Size(458, 40),
                Color.FromArgb(36, 26, 24),
                Color.FromArgb(255, 214, 186)
            );
            btnExit.Font = new Font("Segoe UI", 9f, FontStyle.Bold);
            btnExit.FlatAppearance.BorderSize = 1;
            btnExit.FlatAppearance.BorderColor = Color.FromArgb(255, 107, 26);
            btnExit.Click += (s, e) => Close();
            Controls.Add(btnExit);
        }

        private static Button CreateStyledButton(string text, Point loc, Size size, Color bg, Color fg)
        {
            var btn = new Button
            {
                Text = text,
                Location = loc,
                Size = size,
                BackColor = bg,
                ForeColor = fg,
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
                Cursor = Cursors.Hand
            };
            btn.FlatAppearance.BorderSize = 0;
            return btn;
        }

        private void OnFirstShown(object sender, EventArgs e)
        {
            OpenControlConsole();
        }

        private DialogResult ShowSaveExitDialog()
        {
            using (var dlg = new Form())
            {
                dlg.Text = "Save & Exit — Youth Ignite 2026";
                dlg.FormBorderStyle = FormBorderStyle.FixedDialog;
                dlg.MaximizeBox = false;
                dlg.MinimizeBox = false;
                dlg.StartPosition = FormStartPosition.CenterParent;
                dlg.ClientSize = new Size(476, 252);
                dlg.BackColor = Color.FromArgb(10, 14, 22);
                dlg.ForeColor = Color.White;

                var accent = new Panel { Dock = DockStyle.Top, Height = 4 };
                accent.Paint += (s, ev) =>
                {
                    using (var brush = new LinearGradientBrush(
                        accent.ClientRectangle,
                        Color.FromArgb(255, 107, 26),
                        Color.FromArgb(8, 196, 232),
                        0f))
                    {
                        ev.Graphics.FillRectangle(brush, accent.ClientRectangle);
                    }
                };
                dlg.Controls.Add(accent);

                dlg.Controls.Add(new Label
                {
                    Text = "SAVE EVERYTHING BEFORE EXITING?",
                    Font = new Font("Segoe UI", 12f, FontStyle.Bold),
                    ForeColor = Color.White,
                    Location = new Point(24, 22),
                    AutoSize = true
                });

                string lastSavedInfo = _server.LastSavedLocalTime.HasValue
                    ? "Last saved: " + _server.LastSavedLocalTime.Value.ToString("h:mm:ss tt")
                    : "Click 'Save Everything & Exit' to flush all worship lyrics, stage texts, and open edits to disk.";

                dlg.Controls.Add(new Label
                {
                    Text = "All worship lyrics, session slates, Q&A questions, and settings will be written permanently to:\n" + _server.DataRoot + "\n\n" + lastSavedInfo,
                    Font = new Font("Segoe UI", 8.5f, FontStyle.Regular),
                    ForeColor = Color.FromArgb(192, 206, 224),
                    Location = new Point(24, 54),
                    Size = new Size(428, 76)
                });

                var btnSaveExit = CreateStyledButton(
                    "SAVE EVERYTHING & EXIT",
                    new Point(24, 142),
                    new Size(428, 42),
                    Color.FromArgb(255, 107, 26),
                    Color.White
                );
                btnSaveExit.DialogResult = DialogResult.Yes;
                dlg.Controls.Add(btnSaveExit);

                var btnExitNoSave = CreateStyledButton(
                    "EXIT WITHOUT SAVING",
                    new Point(24, 194),
                    new Size(224, 36),
                    Color.FromArgb(34, 24, 28),
                    Color.FromArgb(255, 192, 192)
                );
                btnExitNoSave.Font = new Font("Segoe UI", 8.5f, FontStyle.Bold);
                btnExitNoSave.FlatAppearance.BorderSize = 1;
                btnExitNoSave.FlatAppearance.BorderColor = Color.FromArgb(140, 56, 60);
                btnExitNoSave.DialogResult = DialogResult.No;
                dlg.Controls.Add(btnExitNoSave);

                var btnCancel = CreateStyledButton(
                    "CANCEL",
                    new Point(258, 194),
                    new Size(194, 36),
                    Color.FromArgb(22, 28, 40),
                    Color.FromArgb(215, 226, 240)
                );
                btnCancel.Font = new Font("Segoe UI", 8.5f, FontStyle.Bold);
                btnCancel.FlatAppearance.BorderSize = 1;
                btnCancel.FlatAppearance.BorderColor = Color.FromArgb(58, 72, 92);
                btnCancel.DialogResult = DialogResult.Cancel;
                dlg.Controls.Add(btnCancel);

                dlg.AcceptButton = btnSaveExit;
                dlg.CancelButton = btnCancel;
                return dlg.ShowDialog(this);
            }
        }

        private void OnClosing(object sender, FormClosingEventArgs e)
        {
            if (e.CloseReason == CloseReason.UserClosing && !_skipExitPrompt)
            {
                DialogResult choice = ShowSaveExitDialog();
                if (choice == DialogResult.Cancel)
                {
                    e.Cancel = true;
                    return;
                }
                if (choice == DialogResult.Yes)
                {
                    try
                    {
                        Cursor = Cursors.WaitCursor;
                        if (_statusLabel != null)
                        {
                            _statusLabel.Text = "●  Saving all worship lyrics, texts & settings to disk...";
                            _statusLabel.ForeColor = Color.FromArgb(112, 232, 255);
                            _statusLabel.Refresh();
                        }
                        Application.DoEvents();
                        // Ask the open Control Console window to commit any open editors and save all state
                        bool consoleAcked = _server.RequestConsoleSaveAndWait(3500);
                        if (!consoleAcked)
                        {
                            // Even if Console window was already closed, ensure a fresh backup snapshot of current disk files
                            _server.CreateManualSnapshotBackup();
                        }
                    }
                    catch (Exception ex)
                    {
                        Program.LogSafeError("SaveOnExit", ex);
                    }
                    finally
                    {
                        Cursor = Cursors.Default;
                    }
                }
            }
            try { SetThreadExecutionState(ES_CONTINUOUS); } catch { }
            CloseStageScreen();
            CloseConsoleWindows();
            _server.Dispose();
        }

        private void OpenControlConsole()
        {
            string url = _server.BaseUrl + "/index.html";
            if (!string.IsNullOrEmpty(_browserExe))
            {
                var p = Screen.PrimaryScreen.WorkingArea;
                int w = Math.Min(1440, Math.Max(1024, p.Width - 60));
                int h = Math.Min(900, Math.Max(680, p.Height - 60));
                string args =
                    "--app=\"" + url + "\" " +
                    "--user-data-dir=\"" + _profileDir + "\" " +
                    "--window-size=" + w + "," + h + " " +
                    "--start-maximized " +
                    "--autoplay-policy=no-user-gesture-required " +
                    "--no-first-run --no-default-browser-check";
                LaunchProcess(_browserExe, args);
            }
            else
            {
                LaunchProcess(url, "");
            }
        }

        private void OpenStageScreen()
        {
            string url = _server.BaseUrl + "/stage.html?autofs=1";
            if (!string.IsNullOrEmpty(_browserExe))
            {
                Screen target = Screen.PrimaryScreen;
                foreach (Screen sc in Screen.AllScreens)
                {
                    if (!sc.Primary)
                    {
                        target = sc;
                        break;
                    }
                }

                IntPtr consoleHwnd = FindWindowByTitle("LED Wall Controller");
                IntPtr existingStage = FindWindowByTitle("LED Wall Stage Display");

                if (existingStage == IntPtr.Zero)
                {
                    string args =
                        "--app=\"" + url + "\" " +
                        "--user-data-dir=\"" + _profileDir + "\" " +
                        "--window-position=" + target.Bounds.X + "," + target.Bounds.Y + " " +
                        "--window-size=" + target.Bounds.Width + "," + target.Bounds.Height + " " +
                        "--start-fullscreen --autoplay-policy=no-user-gesture-required " +
                        "--no-first-run --no-default-browser-check";
                    LaunchProcess(_browserExe, args);
                }

                ThreadPool.QueueUserWorkItem(_ => EnsureStageFullscreen(target, consoleHwnd));
            }
            else
            {
                LaunchProcess(url, "");
            }
        }

        private void CloseStageScreen()
        {
            CloseWindowsByTitle("LED Wall Stage Display", "CloseStageScreen");
        }

        private void CloseConsoleWindows()
        {
            CloseWindowsByTitle("LED Wall Controller", "CloseConsoleWindows");
        }

        private void CloseWindowsByTitle(string titleFragment, string logSource)
        {
            try
            {
                var targets = new List<IntPtr>();
                EnumWindows((hWnd, lParam) =>
                {
                    if (!IsWindowVisible(hWnd)) return true;
                    int len = GetWindowTextLength(hWnd);
                    if (len <= 0) return true;
                    var sb = new StringBuilder(len + 1);
                    GetWindowText(hWnd, sb, sb.Capacity);
                    if (sb.ToString().IndexOf(titleFragment, StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        targets.Add(hWnd);
                    }
                    return true;
                }, IntPtr.Zero);

                foreach (IntPtr hwnd in targets)
                {
                    PostMessage(hwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                }
            }
            catch (Exception ex)
            {
                Program.LogSafeError(logSource, ex);
            }
        }

        private void EnsureStageFullscreen(Screen target, IntPtr consoleHwnd)
        {
            lock (_stageLaunchLock)
            {
                try
                {
                    IntPtr stageHwnd = IntPtr.Zero;
                    for (int i = 0; i < 80; i++)
                    {
                        stageHwnd = FindWindowByTitle("LED Wall Stage Display");
                        if (stageHwnd != IntPtr.Zero) break;
                        Thread.Sleep(100);
                    }
                    if (stageHwnd == IntPtr.Zero) return;

                    Thread.Sleep(260);
                    Rectangle bounds = target.Bounds;

                    if (IsNativeFullscreenOnBounds(stageHwnd, bounds))
                    {
                        ForceForegroundWindow(stageHwnd);
                        if (Screen.AllScreens.Length > 1 && consoleHwnd != IntPtr.Zero)
                        {
                            Thread.Sleep(80);
                            ForceForegroundWindow(consoleHwnd);
                        }
                        return;
                    }

                    if (IsIconic(stageHwnd))
                    {
                        ShowWindow(stageHwnd, SW_RESTORE);
                        Thread.Sleep(120);
                    }

                    int winW = Math.Max(640, Math.Min(1280, bounds.Width - 60));
                    int winH = Math.Max(420, Math.Min(720, bounds.Height - 60));
                    SetWindowPos(stageHwnd, IntPtr.Zero, bounds.X + 30, bounds.Y + 30, winW, winH, SWP_SHOWWINDOW);
                    Thread.Sleep(180);

                    for (int attempt = 0; attempt < 2; attempt++)
                    {
                        if (IsNativeFullscreenOnBounds(stageHwnd, bounds)) break;
                        ForceForegroundWindow(stageHwnd);
                        Thread.Sleep(120);
                        SendF11Key();

                        for (int wait = 0; wait < 10; wait++)
                        {
                            Thread.Sleep(100);
                            if (IsNativeFullscreenOnBounds(stageHwnd, bounds)) break;
                        }
                    }

                    if (Screen.AllScreens.Length > 1 && consoleHwnd != IntPtr.Zero)
                    {
                        Thread.Sleep(120);
                        ForceForegroundWindow(consoleHwnd);
                    }
                }
                catch (Exception ex)
                {
                    Program.LogSafeError("EnsureStageFullscreen", ex);
                }
            }
        }

        private static IntPtr FindWindowByTitle(string titleFragment)
        {
            IntPtr found = IntPtr.Zero;
            EnumWindows((hWnd, lParam) =>
            {
                if (!IsWindowVisible(hWnd)) return true;
                int len = GetWindowTextLength(hWnd);
                if (len <= 0) return true;
                var sb = new StringBuilder(len + 1);
                GetWindowText(hWnd, sb, sb.Capacity);
                if (sb.ToString().IndexOf(titleFragment, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    found = hWnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        private static bool IsNativeFullscreenOnBounds(IntPtr hWnd, Rectangle bounds)
        {
            RECT r;
            if (!GetWindowRect(hWnd, out r)) return false;
            long style = GetWindowStyle(hWnd);
            bool borderless = (style & WS_CAPTION) == 0 && (style & WS_THICKFRAME) == 0;
            bool coversMonitor =
                r.Left <= bounds.Left + 4 &&
                r.Top <= bounds.Top + 4 &&
                r.Right >= bounds.Right - 4 &&
                r.Bottom >= bounds.Bottom - 4;
            return borderless && coversMonitor;
        }

        private static void ForceForegroundWindow(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero) return;
            IntPtr fg = GetForegroundWindow();
            if (fg == hWnd) return;

            uint dummy;
            uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;
            uint curThread = GetCurrentThreadId();
            uint targetThread = GetWindowThreadProcessId(hWnd, out dummy);

            bool attachedFg = false;
            bool attachedTarget = false;
            try
            {
                if (fgThread != 0 && fgThread != curThread)
                    attachedFg = AttachThreadInput(curThread, fgThread, true);
                if (targetThread != 0 && targetThread != curThread)
                    attachedTarget = AttachThreadInput(curThread, targetThread, true);

                BringWindowToTop(hWnd);
                SetForegroundWindow(hWnd);
            }
            finally
            {
                if (attachedTarget) AttachThreadInput(curThread, targetThread, false);
                if (attachedFg) AttachThreadInput(curThread, fgThread, false);
            }
        }

        private static void SendF11Key()
        {
            var inputs = new INPUT[2];
            inputs[0].type = INPUT_KEYBOARD;
            inputs[0].u.ki.wVk = VK_F11;
            inputs[1].type = INPUT_KEYBOARD;
            inputs[1].u.ki.wVk = VK_F11;
            inputs[1].u.ki.dwFlags = KEYEVENTF_KEYUP;
            SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        }

        private static void LaunchProcess(string file, string args)
        {
            try
            {
                Process.Start(new ProcessStartInfo
                {
                    FileName = file,
                    Arguments = args,
                    UseShellExecute = string.IsNullOrEmpty(args)
                });
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Could not open window: " + ex.Message,
                    "Youth Ignite 2026",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
            }
        }

        private static string FindChromiumBrowser()
        {
            string[] candidates =
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe")
            };

            foreach (string path in candidates)
            {
                if (!string.IsNullOrEmpty(path) && File.Exists(path)) return path;
            }
            return null;
        }
    }
}
