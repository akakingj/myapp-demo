// MGU_Demo.exe - double-click instead of mgu_demo.bat: runs it beside this file, as it is, in this window (each start
// fetches the newest code of the repositories first, then the demo). Node.js and Python from node\ and python\ beside
// it when make_exe.cmd portable put them there, else the PC's own. Built by make_exe.cmd with the C# compiler of
// Windows' own .NET Framework 4 (csc.exe): nothing to download for it.
using System;
using System.Diagnostics;
using System.IO;
using System.Text;

static class MguDemo
{
    static int Main(string[] args)
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        try { Console.Title = "MGU demo"; } catch (Exception) { }
        string bat = Path.Combine(dir, "mgu_demo.bat");
        if (!File.Exists(bat))
        {
            Console.WriteLine("mgu_demo.bat 이 이 exe 옆에 없습니다: " + dir);
            Console.WriteLine("MGU_Demo.exe 는 런처 폴더(mgu_demo.bat, mgu_demo_update.js 가 있는 곳)에 두어야 합니다.");
            Wait();
            return 1;
        }
        StringBuilder line = new StringBuilder("/c \"\"" + bat + "\"");
        foreach (string a in args) line.Append(" \"" + a.Replace("\"", "") + "\"");
        line.Append("\"");
        ProcessStartInfo psi = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"), line.ToString());
        psi.UseShellExecute = false;
        psi.WorkingDirectory = dir;
        // the portable Node.js and Python beside it, first on PATH (the demo's own finds them there)
        string path = Environment.GetEnvironmentVariable("PATH") ?? "";
        string node = Path.Combine(dir, "node"), py = Path.Combine(dir, "python");
        if (File.Exists(Path.Combine(py, "python.exe")))
        {
            path = py + ";" + path;
            psi.EnvironmentVariables["DEMO_PYTHON"] = Path.Combine(py, "python.exe");
        }
        if (File.Exists(Path.Combine(node, "node.exe"))) path = node + ";" + path;
        psi.EnvironmentVariables["PATH"] = path;
        try
        {
            Process p = Process.Start(psi);
            p.WaitForExit();
            return p.ExitCode;
        }
        catch (Exception e)
        {
            Console.WriteLine("mgu_demo.bat 을 실행하지 못했습니다: " + e.Message);
            Wait();
            return 1;
        }
    }

    static void Wait()
    {
        Console.WriteLine();
        Console.WriteLine("아무 키나 누르면 닫힙니다.");
        try { Console.ReadKey(true); } catch (Exception) { }
    }
}
