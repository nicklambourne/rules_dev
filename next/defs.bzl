"""Next.js entry point."""

load("//dev:defs.bzl", "dev_server")

def next_dev(name, app, **kwargs):
    """Run the app's dev script in the projected workspace.

    Args:
        name: Name of the runnable target.
        app: Application target with DevInfo or a supported JS/TS graph.
        **kwargs: Additional dev_server attributes, including install, root and data.
    """
    dev_server(name = name, app = app, adapter = "next", **kwargs)
