"""A custom application rule with its own entry point and a JS dependency."""

load("@rules_dev//dev:defs.bzl", "DevGraphInfo", "DevInfo", "DevOwnershipInfo", "dev_graph")

def _probe_impl(ctx):
    graph = ctx.attr.app[DevGraphInfo]
    files = graph.files.to_list()
    tree = ctx.actions.declare_directory(ctx.label.name + ".tree")
    ctx.actions.run_shell(
        outputs = [tree],
        arguments = [tree.path],
        command = """mkdir -p "$1"; echo 'export const answer = 42' > "$1/value.mjs" """,
    )
    outputs = {f.short_path: f for f in files if not f.is_source}
    outputs["generated"] = tree
    return [
        DevInfo(
            root = "",
            sources = depset([ctx.file.entry] + [f for f in files if f.is_source]),
            outputs = outputs,
            install = depset(ctx.files.install),
            watch = graph.inputs,
        ),
        DevOwnershipInfo(
            files = depset([ctx.file.entry, tree]),
            deps = [ctx.attr.app.label],
            npm = [],
        ),
    ]

probe = rule(
    implementation = _probe_impl,
    attrs = {
        "entry": attr.label(allow_single_file = True, mandatory = True),
        "app": attr.label(aspects = [dev_graph], mandatory = True),
        "install": attr.label_list(allow_files = True),
    },
)
