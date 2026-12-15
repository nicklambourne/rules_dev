"""Restrict filesystem access for a persistent worker and its descendants."""

import os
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


def macos(readable, scratch):
    if not os.access("/usr/bin/sandbox-exec", os.X_OK):
        raise SystemExit("rules_dev isolation requires /usr/bin/sandbox-exec on macOS")
    # Pass paths as parameters, never interpolate them into the profile.
    params = []
    paths = []
    for i, path in enumerate(readable):
        params.extend(["-D", f"READ{i}={path}"])
        paths.append(f'(subpath (param "READ{i}"))')
    profile = """
(version 1)
(allow default)
(deny file-read-data file-write*)
(allow file-read-data (literal "/") (subpath (param "WORK")) %s)
(allow file-write* (subpath (param "APP")) (subpath (param "HOME")))
(allow file-read-data file-write* (literal "/dev/null"))
""" % " ".join(paths)
    return ["/usr/bin/sandbox-exec", "-D", "WORK=" + scratch, "-D", "APP=" + workspace, "-D", "HOME=" + home, *params, "-p", profile]


scratch, *command = sys.argv[1:]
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
if sys.platform == "linux":
    command = linux(readable, scratch) + command
else:
    command = macos(readable, scratch) + command

env = {k: os.environ[k] for k in ("LANG", "TERM", "NEXT_TELEMETRY_DISABLED") if k in os.environ}
if "RULES_DEV_OWNERS" in os.environ:
    env["RULES_DEV_OWNERS"] = os.environ["RULES_DEV_OWNERS"]
    env["NODE_OPTIONS"] = os.environ["NODE_OPTIONS"]
env.update(HOME=home, TMPDIR=home, RULES_DEV_ISOLATED="1", PATH=tools + ":/usr/bin:/bin")
os.execvpe(command[0], command, env)
