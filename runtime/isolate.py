"""Restrict filesystem access for a persistent worker and its descendants."""

import ctypes as c
import os
import platform
import shutil
import sys


def linux(readable, scratch):
    bwrap = shutil.which("bwrap")
    if not bwrap:
        raise SystemExit("rules_dev isolation requires bubblewrap (bwrap)")
    args = [
        bwrap, "--die-with-parent", "--unshare-user", "--unshare-pid",
        "--unshare-ipc", "--unshare-uts", "--proc", "/proc", "--dev", "/dev",
        "--tmpfs", "/tmp",
    ]
    for path in readable:
        args.extend(["--ro-bind", path, path])
    # Only the projection and the worker's private home are writable.
    return args + [
        "--ro-bind", scratch, scratch,
        "--bind", workspace, workspace, "--bind", home, home,
        "--chdir", os.getcwd(), "--",
    ]


def landlock(readable, scratch):
    # Linux UAPI, landlock.h. Require ABI 3 for TRUNCATE as well as REFER.
    if platform.machine() not in ("x86_64", "aarch64"):
        raise SystemExit("rules_dev isolation requires Linux x86_64 or arm64")
    libc = c.CDLL(None, use_errno=True)

    def call(number, *args):
        result = libc.syscall(number, *args)
        if result < 0:
            raise OSError(c.get_errno(), os.strerror(c.get_errno()))
        return result

    create, add, restrict = 444, 445, 446
    if call(create, 0, 0, 1) < 3:
        raise SystemExit("rules_dev isolation requires Landlock ABI 3 or newer")
    all_fs = (1 << 15) - 1
    execute, write, read, list_dir = 1, 2, 4, 8
    rules = call(create, c.byref(c.c_uint64(all_fs)), 8, 0)

    class PathRule(c.Structure):
        _pack_ = 1
        _fields_ = [("allowed_access", c.c_uint64), ("parent_fd", c.c_int)]

    def allow(path, access):
        with_fd = os.open(path, os.O_PATH | os.O_CLOEXEC)
        try:
            call(add, rules, 1, c.byref(PathRule(access, with_fd)), 0)
        finally:
            os.close(with_fd)

    for path in readable:
        allow(path, execute | read | (list_dir if os.path.isdir(path) else 0))
    # Node reads /proc/self/stat in each new worker. This backend is
    # intended for a dedicated container with its own private procfs.
    allow("/proc", read | list_dir)
    for device in ["/dev/urandom", "/dev/random"]:
        allow(device, read)
    allow(scratch, execute | read | list_dir)
    allow(workspace, all_fs)
    allow(home, all_fs)
    allow("/dev/null", read | write | (1 << 14))
    if libc.prctl(38, 1, 0, 0, 0):  # PR_SET_NO_NEW_PRIVS
        raise OSError(c.get_errno(), os.strerror(c.get_errno()))
    call(restrict, rules, 0)
    os.close(rules)


def macos(readable, scratch):
    # Pass paths as parameters, never interpolate them into the profile.
    params = {"WORK": scratch, "APP": workspace, "HOME": home}
    paths = []
    for i, path in enumerate(readable):
        params[f"READ{i}"] = path
        paths.append(f'(subpath (param "READ{i}"))')
    profile = """
(version 1)
(allow default)
(deny file-read-data file-write*)
(allow file-read-data (literal "/") (subpath (param "WORK")) %s)
(allow file-write* (subpath (param "APP")) (subpath (param "HOME")))
(allow file-read-data file-write* (literal "/dev/null"))
""" % " ".join(paths)
    # Use the host Seatbelt library directly. It is a private API, so keep
    # the command-line frontend for systems without this entry point.
    try:
        init = c.CDLL("/usr/lib/libsandbox.1.dylib").sandbox_init_with_parameters
    except (AttributeError, OSError):
        if not os.access("/usr/bin/sandbox-exec", os.X_OK):
            raise SystemExit("rules_dev isolation requires macOS Seatbelt")
        args = ["/usr/bin/sandbox-exec"]
        for key, value in params.items():
            args.extend(["-D", key + "=" + value])
        return args + ["-p", profile]

    strings = [os.fsencode(item) for pair in params.items() for item in pair]
    values = (c.c_char_p * (len(strings) + 1))(*strings, None)
    error = c.c_char_p()
    init.argtypes = [c.c_char_p, c.c_uint64, c.POINTER(c.c_char_p), c.POINTER(c.c_char_p)]
    if init(profile.encode(), 0, values, c.byref(error)):
        raise SystemExit("Seatbelt rejected the worker policy: " + os.fsdecode(error.value or b"unknown error"))
    return []


scratch, backend, names, *command = sys.argv[1:]
if backend == "landlock" and sys.platform != "linux":
    raise SystemExit("Landlock requires Linux")
scratch = os.path.realpath(scratch)
workspace = os.path.join(scratch, "workspace")
home = os.path.join(scratch, "home")
os.makedirs(home, exist_ok=True)
system = [
    "/bin", "/usr/bin", "/usr/lib", "/usr/lib64", "/lib", "/lib64", "/usr/share",
    "/etc/ld.so.cache", "/etc/hosts", "/etc/nsswitch.conf", "/etc/resolv.conf",
    "/etc/ssl", "/nix/store",
]
if sys.platform == "darwin":
    system.extend(["/dev/urandom", "/dev/random", "/System", "/usr/libexec", "/private/var/db/timezone"])
elif sys.platform != "linux":
    raise SystemExit("No rules_dev isolation backend for " + sys.platform)

# Only expose the selected executables and pnpm's package, not every PATH entry.
tools = os.path.join(scratch, "bin")
os.makedirs(tools, exist_ok=True)
for name in ("node", "pnpm"):
    tool = shutil.which(name)
    if not tool:
        continue
    real = os.path.realpath(tool)
    link = os.path.join(tools, name)
    if not os.path.lexists(link):
        os.symlink(real, link)
    system.append(real)
    package = os.path.dirname(os.path.dirname(real))
    if name == "pnpm" and os.path.basename(package) == "pnpm":
        system.append(package)

readable = sorted({p for p in system if os.path.exists(p)})
env = {k: os.environ[k] for k in ("LANG", "TERM", "NEXT_TELEMETRY_DISABLED") if k in os.environ}
if names:
    env.update({key: os.environ[key] for key in names.split(",")})
if os.environ.get("RULES_DEV_STATE_DIR") == os.path.join(home, "state"):
    env["RULES_DEV_STATE_DIR"] = os.path.join(home, "state")
if "RULES_DEV_OWNERS" in os.environ:
    env["RULES_DEV_OWNERS"] = os.environ["RULES_DEV_OWNERS"]
    env["NODE_OPTIONS"] = os.environ["NODE_OPTIONS"]
env.update(HOME=home, TMPDIR=home, RULES_DEV_ISOLATED="1", PATH=tools + ":/usr/bin:/bin")
# Resolve the command before restricting access to Python's own modules.
executable = shutil.which(command[0], path=env["PATH"])
if not executable:
    raise SystemExit("rules_dev cannot find " + command[0])
if backend == "landlock":
    landlock(readable, scratch)
elif sys.platform == "linux":
    command = linux(readable, scratch) + command
    executable = command[0]
else:
    prefix = macos(readable, scratch)
    if prefix:
        command = prefix + command
        executable = command[0]
os.execve(executable, command, env)
