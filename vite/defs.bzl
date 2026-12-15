"""Vite entry point."""

load("//dev:defs.bzl", "dev_server")

def vite_dev(name, app, strict = True, **kwargs):
    """Run Vite with direct-dependency checks for owned modules by default.

    Args:
        name: Name of the runnable target.
        app: Application target with DevInfo or a supported JS/TS graph.
        strict: Check direct dependencies of owned Vite modules.
        **kwargs: Additional dev_server attributes, including install, root and data.
    """
    dev_server(name = name, app = app, adapter = "vite", strict = strict, **kwargs)
