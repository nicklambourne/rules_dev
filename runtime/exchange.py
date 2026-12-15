"""Publish a prepared directory without an interval of missing outputs."""

import ctypes
import os
import sys


def exchange(prepared, active):
    libc = ctypes.CDLL(None, use_errno=True)
    src = os.fsencode(prepared)
    dst = os.fsencode(active)
    if sys.platform == "linux":
        # renameat2(AT_FDCWD, ..., AT_FDCWD, ..., RENAME_EXCHANGE)
        status = libc.renameat2(-100, src, -100, dst, 2)
    elif sys.platform == "darwin":
        status = libc.renamex_np(src, dst, 2)  # RENAME_SWAP
    else:
        raise RuntimeError("Directory exchange requires Linux or macOS")
    if status != 0:
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code), active)


if __name__ == "__main__":
    exchange(*sys.argv[1:])
