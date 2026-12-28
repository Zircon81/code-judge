"""
判题沙箱：在学生代码运行前把危险的系统能力关掉。

设计取舍
--------
这不是内核级隔离（容器才能做到），目标是挡住「随手写一句」的破坏：

    import os; os.system('del /f /q C:\\*.*')
    import shutil; shutil.rmtree('..')
    print(open('data/pepper.key').read())

做法是两层：
  1. audit hook（Python 3.8+）拦截进程执行、建连、动态加载；
  2. 包装内建 open，把写入限制在当前临时目录，读取限制在
     「临时目录 + Python 安装目录」。

第 2 条必须放行 Python 安装目录，否则解释器自己导入模块就会被拦。
同理，读取放行的范围也不能太窄 —— 判题的正确性优先于防住所有泄露。

真正防死心眼的攻击需要容器；这里只保证「正常做题的人不会有问题，
顺手试试的人会被拦下并看到明确的拒绝原因」。
"""

import builtins
import os
import runpy
import sys
import re
import traceback

"""报错里显示的学生文件名。真实路径（临时目录 + 随机串）不对外暴露。"""
_STUDENT_NAME = 'main.py'

WORK = os.path.realpath(os.getcwd())


def _norm(p):
    """把路径归一化；拿到 int（文件描述符）时返回空串。"""
    if isinstance(p, int):
        return ''
    try:
        return os.path.realpath(os.fspath(p))
    except Exception:
        return ''


def _inside(path, roots):
    real = _norm(path)
    if not real:
        return True  # 文件描述符：不是能用来偷数据的路径
    for root in roots:
        if real == root or real.startswith(root + os.sep):
            return True
    return False


# 允许读的根：当前工作目录 + Python 自身安装目录 + 系统临时目录
READ_ROOTS = [WORK, os.path.realpath(sys.prefix), os.path.realpath(sys.base_prefix)]
for _p in (os.path.dirname(os.__file__),):
    READ_ROOTS.append(os.path.realpath(_p))
READ_ROOTS = [p for p in READ_ROOTS if p]

_real_open = builtins.open


def guarded_open(file, mode='r', *args, **kwargs):
    writing = any(ch in mode for ch in 'wax+')

    if writing:
        # 只允许写当前临时目录：学生总要有地方存中间结果
        if not _inside(file, [WORK]):
            raise PermissionError(
                '[沙箱] 禁止写入工作目录之外的文件：%s' % _norm(file)
            )
        return _real_open(file, mode, *args, **kwargs)

    # 读：放行工作目录与 Python 安装目录，其余拒绝
    if not _inside(file, READ_ROOTS):
        raise PermissionError(
            '[沙箱] 禁止读取题目目录之外的文件：%s' % _norm(file)
        )
    return _real_open(file, mode, *args, **kwargs)


builtins.open = guarded_open

# ---- audit hook：拦进程执行、网络、动态加载 ----

_BLOCKED_PREFIX = (
    'os.system',
    'os.exec',
    'os.posix_spawn',
    'os.spawn',
    'subprocess.Popen',
    'socket.connect',
    'socket.bind',
    'socket.getaddrinfo',
    'socket.gethostbyname',
    'ctypes.dlopen',
    'ctypes.dlsym',
    'ctypes.call_function',
)

# 这些事件正常做题根本用不到，直接拒
_BLOCKED_EVENT = (
    'os.remove', 'os.rename', 'os.rmdir', 'os.mkdir', 'os.chmod', 'os.chown',
    'os.link', 'os.symlink', 'os.truncate', 'os.utime',
    'shutil.rmtree', 'shutil.copyfile', 'shutil.move', 'shutil.copymode',
)


# 只在学生代码执行期间生效。沙箱自己也要用 ctypes 读内存，
# 如果全局拦截，连统计内存这一步都会把自己拦死。
_STUDENT_RUNNING = False


def hook(event, args):
    if not _STUDENT_RUNNING:
        return

    if event.startswith(_BLOCKED_PREFIX):
        raise PermissionError('[沙箱] 禁止的操作：' + event)

    if event in _BLOCKED_EVENT:
        # 临时目录内的文件操作是合理的（写中间结果、清理自己的临时文件）
        if args and _inside(args[0], [WORK]):
            return
        raise PermissionError('[沙箱] 禁止在题目目录之外执行该操作：' + event)

    # ---- 兜住所有 open 路径 ----
    #
    # 只包装 builtins.open 是不够的：os.open / io.open / pathlib.Path.open
    # 都走 C 层，完全绕开被替换的函数。实测
    #
    #     import os
    #     fd = os.open(r'...\data\pepper.key', os.O_RDONLY)
    #
    # 能直接读到密钥文件，接口只用一句 os.open 就破了。
    #
    # audit hook 的 'open' 事件在这三条路径上都会触发（参数是
    # (path, mode, flags)），所以在这一层把关才漏不掉。
    if event == 'open':
        path = args[0] if args else None
        mode = str(args[1]) if len(args) > 1 and args[1] is not None else 'r'

        # 管道、内存文件等非路径对象直接放行，否则会误伤正常读写
        if not isinstance(path, (str, bytes)) and not hasattr(path, '__fspath__'):
            return

        writing = any(ch in mode for ch in ('w', 'a', 'x', '+'))
        if writing:
            if not _inside(path, [WORK]):
                raise PermissionError(
                    '[沙箱] 禁止写入工作目录之外的文件：%s' % _norm(path)
                )
            return

        if not _inside(path, READ_ROOTS):
            raise PermissionError(
                '[沙箱] 禁止读取题目目录之外的文件：%s' % _norm(path)
            )


sys.addaudithook(hook)


def peak_memory_kb():
    """
    进程峰值内存（KB）。取不到时返回 None —— 宁可不显示，也不编一个数。

    Windows 没有 resource 模块，只能走 ctypes 调 GetProcessMemoryInfo；
    Linux/macOS 用 getrusage，更准也更简单。
    """
    try:
        import resource  # 只存在于类 Unix
        usage = resource.getrusage(resource.RUSAGE_SELF)
        # macOS 返回字节，Linux 返回 KB
        raw = usage.ru_maxrss
        return int(raw / 1024) if sys.platform == 'darwin' else int(raw)
    except Exception:
        pass

    if sys.platform != 'win32':
        return None

    try:
        import ctypes
        from ctypes import wintypes

        class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ('cb', wintypes.DWORD),
                ('PageFaultCount', wintypes.DWORD),
                ('PeakWorkingSetSize', ctypes.c_size_t),
                ('WorkingSetSize', ctypes.c_size_t),
                ('QuotaPeakPagedPoolUsage', ctypes.c_size_t),
                ('QuotaPagedPoolUsage', ctypes.c_size_t),
                ('QuotaPeakNonPagedPoolUsage', ctypes.c_size_t),
                ('QuotaNonPagedPoolUsage', ctypes.c_size_t),
                ('PagefileUsage', ctypes.c_size_t),
                ('PeakPagefileUsage', ctypes.c_size_t),
            ]

        # 必须走 WinDLL 并显式声明 argtypes/restype。
        # 用 windll 且不声明签名时，64 位下句柄会被截断，函数直接返回 0。
        k32 = ctypes.WinDLL('kernel32', use_last_error=True)
        get_mem = k32.K32GetProcessMemoryInfo
        get_mem.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESS_MEMORY_COUNTERS), wintypes.DWORD]
        get_mem.restype = wintypes.BOOL

        counters = PROCESS_MEMORY_COUNTERS()
        counters.cb = ctypes.sizeof(counters)

        handle = k32.GetCurrentProcess()   # 伪句柄 -1 表示当前进程
        if not get_mem(handle, ctypes.byref(counters), counters.cb):
            return None
        return int(counters.PeakWorkingSetSize // 1024)
    except Exception:
        return None


def _scrub(text, target):
    """
    抹掉报错信息里会暴露服务器结构的内容。

    学生只需要知道「我的代码哪一行错了」，不该看到项目路径、用户名、
    临时目录名这些东西 —— 那些对排查没有帮助，反而是信息泄漏。
    """
    text = str(text)

    # 学生脚本自己的完整路径 → 只留文件名
    try:
        text = text.replace(os.path.abspath(target), _STUDENT_NAME)
        text = text.replace(os.path.realpath(target), _STUDENT_NAME)
    except Exception:
        pass

    # 工作目录（临时目录，含随机串）
    for p in (WORK, os.path.dirname(WORK)):
        if p:
            text = text.replace(p, '<工作目录>')

    # 项目根：sandbox.py 所在目录及其上一级
    try:
        here = os.path.dirname(os.path.realpath(__file__))
        for p in (here, os.path.dirname(here), os.path.dirname(os.path.dirname(here))):
            if p and len(p) > 3:
                text = text.replace(p, '<内部>')
    except Exception:
        pass

    # Windows 盘符路径与常见 POSIX 家目录：兜底再扫一遍
    text = re.sub(r'[A-Za-z]:\\[^\s\'"）)]*', '<内部路径>', text)
    text = re.sub(r'(?<![\w.])/(?:home|Users|root|var|opt|usr)/[^\s\'"）)]*', '<内部路径>', text)

    return text


def format_student_traceback(exc, target):
    """
    只保留学生文件里的栈帧，并去掉所有绝对路径。

    原始的 print_exc 会打出三层：runpy.run_path → runpy 内部 → 学生文件。
    前两层是沙箱和标准库，对学生毫无意义，还会暴露项目路径。
    """
    try:
        target_abs = os.path.normcase(os.path.abspath(target))
    except Exception:
        target_abs = ''

    frames = []
    try:
        for f in traceback.extract_tb(exc.__traceback__):
            try:
                same = os.path.normcase(os.path.abspath(f.filename)) == target_abs
            except Exception:
                same = False
            if same:
                frames.append(f)
    except Exception:
        frames = []

    lines = []

    # 语法错误发生在编译阶段，没有常规栈帧，只能从异常自身取位置
    if isinstance(exc, SyntaxError) and getattr(exc, 'lineno', None):
        lines.append('  File "%s", line %d' % (_STUDENT_NAME, exc.lineno))
        if getattr(exc, 'text', None):
            lines.append('    ' + str(exc.text).rstrip())
        detail = exc.msg or 'invalid syntax'
        lines.append('%s: %s' % (type(exc).__name__, detail))
        return '\n'.join(lines)

    if frames:
        lines.append('Traceback (most recent call last):')
        for f in frames:
            lines.append('  File "%s", line %d, in %s' % (_STUDENT_NAME, f.lineno, f.name))
            if f.line:
                lines.append('    ' + f.line.strip())

    # 异常消息里也可能带路径（比如 FileNotFoundError 会回显完整文件名）
    message = _scrub(exc, target)
    lines.append('%s: %s' % (type(exc).__name__, message) if message else type(exc).__name__)

    return '\n'.join(lines)


def main():
    global _STUDENT_RUNNING

    if len(sys.argv) < 2:
        sys.stderr.write('[沙箱] 缺少待运行脚本\n')
        return 2

    target = sys.argv[1]
    sys.argv = [target]

    code = 0
    _STUDENT_RUNNING = True
    try:
        runpy.run_path(target, run_name='__main__')
    except SystemExit as exc:
        code = int(exc.code or 0)
    except BaseException as exc:
        # 学生代码抛异常时，runpy 只把异常往上抛，不会打印。
        # 自己打一份，但要过滤：原始 print_exc 会带出 sandbox.py 与 runpy 的栈帧，
        # 以及服务器上的绝对路径（项目目录、用户名、临时目录随机串）。
        # 学生只需要「main.py 第 N 行报了什么错」。
        sys.stderr.write(format_student_traceback(exc, target) + '\n')
        code = 1
    finally:
        _STUDENT_RUNNING = False

    # 约定格式的尾行，供 judge.js 解析出内存峰值。
    # 放在 stderr 最后一行，前面学生自己的报错不受影响。
    kb = peak_memory_kb()
    if kb is not None:
        sys.stderr.write('\n__PYEXAM_MEM_KB__:%d\n' % kb)

    return code


if __name__ == '__main__':
    sys.exit(main())
