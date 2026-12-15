"""Next.js entry point."""

load("//dev:defs.bzl", "dev_server")

def next_dev(name, app, **kwargs):
    """Run the app's dev script in the projected workspace."""
    dev_server(name = name, app = app, adapter = "next", **kwargs)
