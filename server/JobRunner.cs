// JobRunner：在 Windows Job Object 里跑一个子进程。
//
// 为什么需要它
// ------------
// 1. 内存上限：C/C++ 编译成二进制后没有任何可挂钩的层，只能靠系统级限制。
//    Job Object 的 ProcessMemoryLimit 由内核执行，超了直接失败，不需要轮询。
// 2. 进程数上限：ActiveProcessLimit = 1，学生代码里 CreateProcess 递归会立刻失败。
// 3. 峰值内存：进程结束后 QueryInformationJobObject 仍能读到 PeakJobMemoryUsed，
//    不会再像 tasklist 轮询那样「程序 200ms 就退出，采样回来时已经没进程了」。
// 4. KillOnJobClose：进程句柄一关，job 里所有进程一起死，不会留下孤儿。
//
// 用法：
//   JobRunner.exe --mem 262144 --procs 1 --timeout 4000 -- prog.exe [args...]
//   （--mem 单位是 KB）
//
// 输出：原样转发子进程 stdout/stderr，最后往 stderr 追加一行内存标记。

using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class JobRunner
{
    // ---- Win32 ----

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr security, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(
        IntPtr job, int infoClass, IntPtr info, uint length);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool QueryInformationJobObject(
        IntPtr job, int infoClass, out JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info, uint length);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateJobObject(IntPtr job, uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);

    // ---- 结构体 ----

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_ACCOUNTING_INFORMATION
    {
        public long TotalUserTime;
        public long TotalKernelTime;
        public long ThisPeriodTotalUserTime;
        public long ThisPeriodTotalKernelTime;
        public uint TotalPageFaultCount;
        public uint TotalProcesses;
        public uint ActiveProcesses;
        public uint TotalTerminatedProcesses;
    }

    private const int JobObjectExtendedLimitInformation = 9;
    private const int JobObjectBasicAccountingInformation = 1;

    private const uint JOB_OBJECT_LIMIT_PROCESS_MEMORY = 0x00000100;
    private const uint JOB_OBJECT_LIMIT_ACTIVE_PROCESS = 0x00000008;
    private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;

    private static long peakKb;
    private static int Main(string[] args)
    {
        int memKb = 262144;
        int maxProcs = 1;
        int timeoutMs = 4000;
        int i = 0;

        try
        {
            for (; i < args.Length; i++)
            {
                if (args[i] == "--") { i++; break; }
                if (args[i] == "--mem" && i + 1 < args.Length) { memKb = int.Parse(args[++i]); continue; }
                if (args[i] == "--procs" && i + 1 < args.Length) { maxProcs = int.Parse(args[++i]); continue; }
                if (args[i] == "--timeout" && i + 1 < args.Length) { timeoutMs = int.Parse(args[++i]); continue; }
                break;
            }
        }
        catch (FormatException)
        {
            Console.Error.WriteLine("JobRunner: 参数格式错误");
            return 2;
        }

        if (i >= args.Length)
        {
            Console.Error.WriteLine("JobRunner: 缺少要执行的程序");
            return 2;
        }

        string exe = args[i];
        var childArgs = new StringBuilder();
        for (int k = i + 1; k < args.Length; k++)
        {
            if (childArgs.Length > 0) childArgs.Append(' ');
            childArgs.Append(Quote(args[k]));
        }

        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero)
        {
            Console.Error.WriteLine("JobRunner: 创建 Job Object 失败");
            return 3;
        }

        try
        {
            // 设置上限。内存由内核强制执行（超了分配失败，程序自己会崩），
            // 进程数限制挡住 fork/CreateProcess 递归。
            var ext = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            ext.BasicLimitInformation.LimitFlags =
                JOB_OBJECT_LIMIT_PROCESS_MEMORY |
                JOB_OBJECT_LIMIT_ACTIVE_PROCESS |
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            ext.BasicLimitInformation.ActiveProcessLimit = (uint)maxProcs;
            ext.ProcessMemoryLimit = (UIntPtr)((ulong)memKb * 1024);

            int size = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr buf = Marshal.AllocHGlobal(size);
            try
            {
                Marshal.StructureToPtr(ext, buf, false);
                if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, buf, (uint)size))
                {
                    Console.Error.WriteLine("JobRunner: 设置 Job 限制失败");
                    return 3;
                }
            }
            finally
            {
                Marshal.FreeHGlobal(buf);
            }

            var psi = new ProcessStartInfo(exe, childArgs.ToString())
            {
                UseShellExecute = false,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };

            Process proc;
            try
            {
                proc = Process.Start(psi);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("JobRunner: 启动失败 - " + ex.Message);
                return 126;
            }

            if (proc == null)
            {
                Console.Error.WriteLine("JobRunner: 启动失败 - 进程为空");
                return 126;
            }

            AssignProcessToJobObject(job, proc.Handle);

            // 转发 stdin / stdout / stderr。
            // stdin 用线程防止死锁：程序可能在读输入的同时已经产出输出。
            var stdinThread = new Thread(() =>
            {
                try
                {
                    using (var input = Console.OpenStandardInput())
                    using (var sink = proc.StandardInput.BaseStream)
                    {
                        input.CopyTo(sink);
                        sink.Flush();
                    }
                }
                catch { /* 程序不读 stdin 时管道会断，忽略 */ }
                finally
                {
                    try { proc.StandardInput.Close(); } catch { }
                }
            });
            stdinThread.IsBackground = true;
            stdinThread.Start();

            var outThread = new Thread(() =>
            {
                try
                {
                    var so = Console.OpenStandardOutput();
                    proc.StandardOutput.BaseStream.CopyTo(so);
                    so.Flush();
                }
                catch { }
            });
            outThread.IsBackground = true;
            outThread.Start();

            var errThread = new Thread(() =>
            {
                try
                {
                    var se = Console.OpenStandardError();
                    proc.StandardError.BaseStream.CopyTo(se);
                    se.Flush();
                }
                catch { }
            });
            errThread.IsBackground = true;
            errThread.Start();

            bool exited = proc.WaitForExit(timeoutMs);
            if (!exited)
            {
                TerminateJobObject(job, 124);
                try { proc.WaitForExit(2000); } catch { }
            }

            outThread.Join(2000);
            errThread.Join(2000);

            // 读峰值内存：进程已经退出，但 job 的统计还在。
            // 这是 Job Object 相比 tasklist 轮询的关键优势 ——
            // 再快的程序也一定能拿到数据，不会出现「采样回来时进程已退出」。
            int extSize = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr outBuf = Marshal.AllocHGlobal(extSize);
            try
            {
                uint returned;
                if (QueryInformationJobObjectRaw(job, JobObjectExtendedLimitInformation, outBuf, (uint)extSize, out returned))
                {
                    var result = (JOBOBJECT_EXTENDED_LIMIT_INFORMATION)Marshal.PtrToStructure(
                        outBuf, typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
                    ulong bytes = result.PeakJobMemoryUsed.ToUInt64();
                    peakKb = (long)(bytes / 1024);
                }
                else
                {
                    Console.Error.WriteLine("JobRunner: 查询峰值内存失败，错误码 " + Marshal.GetLastWin32Error());
                }
            }
            finally
            {
                Marshal.FreeHGlobal(outBuf);
            }

            int exit = exited ? proc.ExitCode : 124;
            if (peakKb > 0)
            {
                Console.Error.WriteLine();
                Console.Error.WriteLine("__PYEXAM_MEM_KB__:" + peakKb);
            }
            return exit;
        }
        finally
        {
            CloseHandle(job);
        }
    }

    // 注意是 5 个参数：JobHandle, InfoClass, Info, InfoLength, ReturnLength。
    // 少写最后一个会把栈搞乱，函数返回 false 且错误码是 998（ERROR_NOACCESS）。
    [DllImport("kernel32.dll", EntryPoint = "QueryInformationJobObject", SetLastError = true)]
    private static extern bool QueryInformationJobObjectRaw(
        IntPtr job, int infoClass, IntPtr info, uint length, out uint returnLength);

    /// <summary>
    /// 按 Windows 命令行规则给单个参数加引号。
    ///
    /// .NET Framework 的 ProcessStartInfo 只能传一整条命令行字符串，
    /// 参数里带空格（比如 python -c "import os; os.system('x')"）会被拆散。
    /// 规则：含空格或引号才加引号；内部 " 写成 \"；结尾的 \ 要翻倍。
    /// </summary>
    private static string Quote(string arg)
    {
        if (arg.Length == 0) return "\"\"";
        bool needQuote = arg.IndexOfAny(new[] { ' ', '\t', '"' }) >= 0;
        if (!needQuote) return arg;

        var sb = new StringBuilder("\"");
        int backslashes = 0;

        foreach (char c in arg)
        {
            if (c == '\\')
            {
                backslashes++;
                continue;
            }
            if (c == '"')
            {
                sb.Append('\\', backslashes * 2 + 1);
                sb.Append('"');
                backslashes = 0;
                continue;
            }
            if (backslashes > 0)
            {
                sb.Append('\\', backslashes);
                backslashes = 0;
            }
            sb.Append(c);
        }

        if (backslashes > 0) sb.Append('\\', backslashes * 2);
        sb.Append('"');
        return sb.ToString();
    }
}
