"""Vite entry point."""

load("//dev:defs.bzl", "dev_server")

def vite_dev(name, app, strict = True, **kwargs):
    """Run Vite with direct-dependency checks for owned modules by default."""
    dev_server(name = name, app = app, adapter = "vite", strict = strict, **kwargs)
