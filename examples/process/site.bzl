"""A small release rule that also describes its inputs for local development."""

load("@rules_dev//dev:defs.bzl", "DevInfo", "generator_inputs", "watched_inputs")

def _site_impl(ctx):
    index = ctx.actions.declare_file(ctx.label.name + ".html")
    ctx.actions.run_shell(
        inputs = [ctx.file.heading, ctx.file.body],
        outputs = [index],
        arguments = [ctx.file.heading.path, ctx.file.body.path, index.path],
        command = 'cat "$1" "$2" > "$3"',
    )
    return [
        DefaultInfo(files = depset([index])),
        DevInfo(
            root = ctx.label.package,
            sources = depset([ctx.file.body]),
            outputs = {"header.html": ctx.file.heading},
            watch = watched_inputs([ctx.attr.heading]),
            install = depset(),
        ),
    ]

site = rule(
    implementation = _site_impl,
    attrs = {
        "body": attr.label(allow_single_file = True, mandatory = True),
        "heading": attr.label(allow_single_file = True, mandatory = True, aspects = [generator_inputs]),
    },
)
