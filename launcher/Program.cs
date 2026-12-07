using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;

namespace SistemaOdontologicoLauncher
{
    static class Program
    {
        private const string AppTitle = "Sistema Odontologico";
        private const string AppUrl = "http://127.0.0.1:3320";
        private const string MutexId = "SistemaOdontologico_SingleInstance_Mutex";

        private static Mutex singleInstanceMutex;
        private static Process nodeProcess;
        private static NotifyIcon trayIcon;
        private static string baseDir;
        private static string logFilePath;
        private static StreamWriter logWriter;
        private static readonly object logLock = new object();

        [STAThread]
        static void Main()
        {
            bool isFirstInstance;
            singleInstanceMutex = new Mutex(true, MutexId, out isFirstInstance);

            if (!isFirstInstance)
            {
                try
                {
                    Process.Start(new ProcessStartInfo(AppUrl) { UseShellExecute = true });
                }
                catch { }
                return;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string logsDir = Path.Combine(baseDir, "logs");
            if (!Directory.Exists(logsDir))
            {
                try { Directory.CreateDirectory(logsDir); } catch { }
            }
            logFilePath = Path.Combine(logsDir, "server.log");

            Application.ApplicationExit += (s, e) => StopNodeServer();
            AppDomain.CurrentDomain.ProcessExit += (s, e) => StopNodeServer();
            Microsoft.Win32.SystemEvents.SessionEnding += (s, e) => StopNodeServer();

            SetupTrayIcon();

            if (!StartNodeServer())
            {
                return;
            }

            ThreadPool.QueueUserWorkItem((state) =>
            {
                bool ready = WaitForServerReady(AppUrl + "/api/health", 15);
                if (ready)
                {
                    try
                    {
                        Process.Start(new ProcessStartInfo(AppUrl) { UseShellExecute = true });
                    }
                    catch (Exception ex)
                    {
                        Log("Erro ao abrir navegador padrao: " + ex.Message);
                    }

                    if (trayIcon != null)
                    {
                        trayIcon.ShowBalloonTip(
                            3500,
                            "Sistema pronto",
                            "O painel foi aberto no navegador. O sistema continua rodando aqui perto do relogio.",
                            ToolTipIcon.Info
                        );
                    }
                }
                else
                {
                    MessageBox.Show(
                        "O servidor demorou para responder.\nVerifique o arquivo 'logs/server.log' para mais detalhes.",
                        AppTitle,
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning
                    );
                }
            });

            Application.Run();
        }

        private static void SetupTrayIcon()
        {
            trayIcon = new NotifyIcon();
            trayIcon.Text = AppTitle;
            trayIcon.Icon = GenerateAppIcon();
            trayIcon.Visible = true;

            ContextMenuStrip menu = new ContextMenuStrip();

            ToolStripMenuItem itemOpen = new ToolStripMenuItem("Abrir painel (Web)");
            itemOpen.Font = new Font(itemOpen.Font, FontStyle.Bold);
            itemOpen.Click += (s, e) => OpenBrowser();
            menu.Items.Add(itemOpen);

            menu.Items.Add(new ToolStripSeparator());

            ToolStripMenuItem itemRestart = new ToolStripMenuItem("Reiniciar servidor");
            itemRestart.Click += (s, e) => RestartServer();
            menu.Items.Add(itemRestart);

            ToolStripMenuItem itemLogs = new ToolStripMenuItem("Ver logs");
            itemLogs.Click += (s, e) => OpenLogs();
            menu.Items.Add(itemLogs);

            ToolStripMenuItem itemData = new ToolStripMenuItem("Abrir pasta de dados (backup)");
            itemData.Click += (s, e) => OpenDataFolder();
            menu.Items.Add(itemData);

            menu.Items.Add(new ToolStripSeparator());

            ToolStripMenuItem itemExit = new ToolStripMenuItem("Encerrar sistema");
            itemExit.Click += (s, e) =>
            {
                trayIcon.Visible = false;
                StopNodeServer();
                Application.Exit();
            };
            menu.Items.Add(itemExit);

            trayIcon.ContextMenuStrip = menu;
            trayIcon.DoubleClick += (s, e) => OpenBrowser();
        }

        private static void OpenBrowser()
        {
            try
            {
                Process.Start(new ProcessStartInfo(AppUrl) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                MessageBox.Show("Nao foi possivel abrir o navegador: " + ex.Message, AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private static void OpenLogs()
        {
            try
            {
                if (File.Exists(logFilePath))
                {
                    Process.Start("notepad.exe", logFilePath);
                }
                else
                {
                    MessageBox.Show("Nenhum log registrado ainda.", AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show("Erro ao abrir log: " + ex.Message, AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private static void OpenDataFolder()
        {
            try
            {
                string dataDir = Path.Combine(baseDir, "data");
                if (!Directory.Exists(dataDir)) Directory.CreateDirectory(dataDir);
                Process.Start("explorer.exe", dataDir);
            }
            catch (Exception ex)
            {
                MessageBox.Show("Erro ao abrir pasta data: " + ex.Message, AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private static string FindNodeExecutable()
        {
            string localEngine = Path.Combine(baseDir, "engine", "node.exe");
            if (File.Exists(localEngine)) return localEngine;

            string rootNode = Path.Combine(baseDir, "node.exe");
            if (File.Exists(rootNode)) return rootNode;

            try
            {
                string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
                foreach (string dir in pathEnv.Split(';'))
                {
                    string candidate = Path.Combine(dir.Trim(), "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
            }
            catch { }

            return null;
        }

        private static bool StartNodeServer()
        {
            string nodePath = FindNodeExecutable();
            if (string.IsNullOrEmpty(nodePath) || !File.Exists(nodePath))
            {
                MessageBox.Show(
                    "O motor do sistema (engine\\node.exe) nao foi encontrado.\n\n" +
                    "Certifique-se de extrair toda a pasta do aplicativo antes de executar.",
                    AppTitle,
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return false;
            }

            string serverScript = Path.Combine(baseDir, "server.js");
            if (!File.Exists(serverScript))
            {
                MessageBox.Show(
                    "O arquivo principal 'server.js' nao foi encontrado na pasta do aplicativo.",
                    AppTitle,
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return false;
            }

            try
            {
                try
                {
                    logWriter = new StreamWriter(new FileStream(logFilePath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite))
                    {
                        AutoFlush = true
                    };
                }
                catch { }

                Log("=== Iniciando Sistema Odontologico [" + DateTime.Now.ToString("dd/MM/yyyy HH:mm:ss") + "] ===");

                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = nodePath,
                    Arguments = "\"" + serverScript + "\"",
                    WorkingDirectory = baseDir,
                    CreateNoWindow = true,
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };

                nodeProcess = new Process { StartInfo = psi, EnableRaisingEvents = true };

                nodeProcess.OutputDataReceived += (s, e) =>
                {
                    if (!string.IsNullOrEmpty(e.Data)) Log("[Node] " + e.Data);
                };

                nodeProcess.ErrorDataReceived += (s, e) =>
                {
                    if (!string.IsNullOrEmpty(e.Data)) Log("[Node-ERR] " + e.Data);
                };

                nodeProcess.Exited += (s, e) =>
                {
                    Log("Processo do Node.js encerrou inesperadamente.");
                };

                nodeProcess.Start();
                nodeProcess.BeginOutputReadLine();
                nodeProcess.BeginErrorReadLine();
                return true;
            }
            catch (Exception ex)
            {
                Log("Falha ao iniciar processo do Node: " + ex.ToString());
                MessageBox.Show(
                    "Erro ao iniciar o servidor: " + ex.Message + "\nConsulte o arquivo logs/server.log para mais detalhes.",
                    AppTitle,
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return false;
            }
        }

        private static void RestartServer()
        {
            StopNodeServer();
            Thread.Sleep(800);
            if (StartNodeServer())
            {
                if (trayIcon != null)
                {
                    trayIcon.ShowBalloonTip(2000, AppTitle, "Servidor reiniciado com sucesso.", ToolTipIcon.Info);
                }
            }
        }

        private static void StopNodeServer()
        {
            try
            {
                if (nodeProcess != null && !nodeProcess.HasExited)
                {
                    Log("Encerrando processo do Node.js...");
                    try
                    {
                        ProcessStartInfo killPsi = new ProcessStartInfo
                        {
                            FileName = "taskkill",
                            Arguments = "/F /T /PID " + nodeProcess.Id,
                            CreateNoWindow = true,
                            UseShellExecute = false
                        };
                        Process kp = Process.Start(killPsi);
                        if (kp != null) kp.WaitForExit(2000);
                    }
                    catch { }

                    if (!nodeProcess.HasExited)
                    {
                        nodeProcess.Kill();
                    }
                    nodeProcess = null;
                }
            }
            catch { }
        }

        private static bool WaitForServerReady(string url, int maxSeconds)
        {
            DateTime start = DateTime.Now;
            while ((DateTime.Now - start).TotalSeconds < maxSeconds)
            {
                try
                {
                    HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
                    request.Timeout = 1000;
                    using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                    {
                        if (response.StatusCode == HttpStatusCode.OK)
                        {
                            return true;
                        }
                    }
                }
                catch
                {
                    Thread.Sleep(300);
                }
            }
            return false;
        }

        private static void Log(string message)
        {
            lock (logLock)
            {
                try
                {
                    if (logWriter != null)
                    {
                        logWriter.WriteLine("[" + DateTime.Now.ToString("HH:mm:ss") + "] " + message);
                    }
                }
                catch { }
            }
        }

        private static Icon GenerateAppIcon()
        {
            try
            {
                using (Bitmap bmp = new Bitmap(32, 32))
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    g.Clear(Color.Transparent);

                    using (LinearGradientBrush brush = new LinearGradientBrush(
                        new Point(0, 0),
                        new Point(32, 32),
                        Color.FromArgb(52, 211, 153),
                        Color.FromArgb(14, 165, 164)
                    ))
                    {
                        g.FillEllipse(brush, 1, 1, 30, 30);
                    }

                    using (Font font = new Font("Segoe UI", 13, FontStyle.Bold, GraphicsUnit.Pixel))
                    using (SolidBrush textBrush = new SolidBrush(Color.White))
                    {
                        StringFormat sf = new StringFormat
                        {
                            Alignment = StringAlignment.Center,
                            LineAlignment = StringAlignment.Center
                        };
                        g.DrawString("SO", font, textBrush, new RectangleF(0, 1, 32, 32), sf);
                    }

                    IntPtr hIcon = bmp.GetHicon();
                    return Icon.FromHandle(hIcon);
                }
            }
            catch
            {
                return SystemIcons.Application;
            }
        }
    }
}
