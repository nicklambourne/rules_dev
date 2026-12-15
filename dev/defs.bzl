"""Public API for development environments derived from configured targets."""

DevInfo = provider(
    doc = "An application projection supplied by a build rule.",
    fields = {
        "root": "Workspace-relative package directory, or empty for the workspace root.",
        "sources": "depset of source Files under root.",
        "outputs": "App-relative path to generated File or directory. Empty path mounts a tree at root.",
        "watch": "depset of generator source paths relative to the execroot.",
        "install": "depset of workspace-relative source Files used to install dependencies.",
    },
)

_Inputs = provider(fields = ["paths"], doc = "Authoring inputs for a generator.")

def _inputs_impl(_target, ctx):
    paths = []
    inherited = []
    for key in dir(ctx.rule.attr):
        attr_value = getattr(ctx.rule.attr, key)
        if type(attr_value) == "dict":
            attr_value = attr_value.values() + attr_value.keys()
        for item in attr_value if type(attr_value) == "list" else [attr_value]:
            if type(item) != "Target":
                continue
            if _Inputs in item:
                inherited.append(item[_Inputs].paths)
            if ctx.rule.kind != "filegroup":
                paths.extend([f.path for f in item.files.to_list() if f.is_source])
    return [_Inputs(paths = depset(paths, transitive = inherited))]

generator_inputs = aspect(
    implementation = _inputs_impl,
    doc = "Follow configured generator dependencies, including private tools and output labels.",
    attr_aspects = ["*"],
    apply_to_generating_rules = True,
)

def watched_inputs(targets):
    """Collect authoring inputs without adding them to the application.

    Args:
        targets: Configured targets on an attribute with the generator_inputs aspect.

    Returns:
        A depset of execroot-relative paths suitable for DevInfo.watch.
    """
    return depset(transitive = [t[_Inputs].paths for t in targets if _Inputs in t])

DevOwnershipInfo = provider(
    doc = "Direct ownership declared by a custom production rule. The target label is the owner.",
    fields = {
        "files": "Depset of directly owned source or generated Files, including tree artifacts.",
        "deps": "List of directly importable first-party Labels.",
        "npm": "List of directly importable package names.",
    },
)

DevGraphInfo = provider(
    doc = "Configured graph from dev_graph. Custom rules can reuse its files and generator inputs.",
    fields = {
        "files": "Depset of first-party Files.",
        "inputs": "Depset of generator input paths.",
        "nodes": "Opaque depset of direct ownership records.",
    },
)

_GRAPH_ATTRS = ["srcs", "assets", "deps", "data", "tools", "app"]

def _node(target, ctx):
    if target.label.workspace_name or target.label.name.startswith("node_modules/"):
        return []
    attrs = ctx.rule.attr
    children = []
    for key in _GRAPH_ATTRS:
        value = getattr(attrs, key, [])
        children.extend([t for t in (value if type(value) == "list" else [value]) if type(t) == "Target"])
    edges = [t[DevGraphInfo] for t in children if DevGraphInfo in t]
    files = []
    nodes = []
    inputs = []
    owner = None
    if DevOwnershipInfo in target:
        owner = target[DevOwnershipInfo]
    elif ctx.rule.kind in ["js_library", "ts_project", "filegroup"]:
        files = [f for f in ctx.rule.files.srcs + getattr(ctx.rule.files, "assets", []) if not f.short_path.startswith("../")]
        if ctx.rule.kind != "filegroup":
            deps = getattr(attrs, "deps", [])
            owner = DevOwnershipInfo(
                files = depset(files),
                deps = [t.label for t in deps if DevGraphInfo in t],
                npm = [t.label.name[13:] for t in deps if t.label.name.startswith("node_modules/")],
            )
    elif DevInfo not in target:
        # A generator's implementation dependencies do not own application modules.
        inputs = [f.path for t in children for f in t.files.to_list() if f.is_source]
        return [DevGraphInfo(files = depset(), nodes = depset(), inputs = depset(inputs, transitive = [e.inputs for e in edges]))]
    if owner:
        files = owner.files.to_list()
        nodes.append(struct(
            label = str(target.label),
            files = tuple(files),
            deps = tuple([str(label) for label in owner.deps]),
            npm = tuple(owner.npm),
        ))
    return [DevGraphInfo(
        files = depset(files, transitive = [e.files for e in edges]),
        nodes = depset(nodes, transitive = [e.nodes for e in edges]),
        inputs = depset(transitive = [e.inputs for e in edges]),
    )]

dev_graph = aspect(
    implementation = _node,
    doc = "Collect configured JS, TS and custom ownership along application dependency attributes.",
    attr_aspects = _GRAPH_ATTRS,
    apply_to_generating_rules = True,
)

def _project_nodes(graph, info):
    # DevInfo controls membership and may relocate generated files or trees.
    # Join on Bazel File identity, never on a path guessed from the label.
    destinations = {f: [_relative(f.short_path, info.root)] for f in info.sources.to_list()}
    for dest, artifact in info.outputs.items():
        destinations.setdefault(artifact, []).append(dest)
    result = []
    for node in graph.nodes.to_list():
        paths = []
        trees = []
        for f in node.files:
            if f in destinations:
                (trees if f.is_directory else paths).extend(destinations[f])
        if paths or trees:
            result.append(dict(label = node.label, paths = paths, trees = trees, deps = node.deps, npm = node.npm))
    return result

def _project(ctx):
    return [DevInfo(
        root = ctx.attr.root,
        sources = depset([f for f in ctx.files.srcs if f.is_source]),
        outputs = _map_outputs(ctx.files.srcs, ctx.attr.root),
        watch = watched_inputs(ctx.attr.srcs),
        install = depset(ctx.files.install),
    )]

def _relative(path, root):
    if root and not path.startswith(root + "/"):
        fail("%s is outside the application root %s" % (path, root))
    return path[len(root) + 1:] if root else path

def _map_outputs(files, root):
    mapped = {}
    for f in files:
        if not f.is_source:
            path = _relative(f.short_path, root)
            if path in mapped:
                fail("Duplicate generated file: " + path)
            mapped[path] = f
    return mapped

dev_project = rule(
    implementation = _project,
    doc = "Expose an existing source list when the release rule has no DevInfo provider.",
    attrs = {
        "srcs": attr.label_list(allow_files = True, aspects = [generator_inputs], doc = "Existing release sources and generated outputs below root."),
        "install": attr.label_list(allow_files = True, doc = "Package manifests, workspace files, patches and lockfile for the frozen install."),
        "root": attr.string(doc = "Workspace-relative application directory. Defaults to the workspace root."),
    },
)

def _server(ctx):
    labels = ctx.attr.app
    graph = labels[DevGraphInfo]
    if DevInfo in labels:
        info = labels[DevInfo]
    else:
        material = graph.files.to_list()
        if not material:
            fail("Expected DevInfo, ts_project, js_library or filegroup: %s" % labels.label)
        info = DevInfo(
            root = ctx.attr.root,
            sources = depset([f for f in material if f.is_source]),
            outputs = _map_outputs(material, ctx.attr.root),
            install = depset(),
            watch = graph.inputs,
        )
    nodes = _project_nodes(graph, info)
    sources = info.sources.to_list() + [f for f in ctx.files.data if f.is_source]
    outputs = dict(info.outputs)
    for dest, artifact in _map_outputs(ctx.files.data, info.root).items():
        if dest in outputs:
            fail("Duplicate generated path: " + dest)
        outputs[dest] = artifact
    watch = depset(transitive = [info.watch, watched_inputs(ctx.attr.data)])
    install = info.install.to_list() + ctx.files.install
    for file in sources + install:
        if not file.is_source:
            fail("Declare generated inputs through the application: %s" % file)
    if ctx.attr.strict and not nodes:
        package = (info.root + "/" if info.root else "") + "package.json"
        if package not in [f.short_path for f in sources + install]:
            fail("Strict imports require an ownership graph or a declared %s" % package)
    manifest = ctx.actions.declare_file(ctx.label.name + ".dev.json")
    ctx.actions.write(manifest, json.encode({
        "version": 1,
        "adapter": ctx.attr.adapter,
        "target": "//%s:%s" % (ctx.label.package, ctx.label.name),
        "root": info.root,
        "sources": sorted(depset([_relative(f.short_path, info.root) for f in sources]).to_list()),
        "outputs": {path: f.path for path, f in outputs.items()},
        "watch": sorted(watch.to_list()),
        "install": sorted(depset([f.short_path for f in install]).to_list()),
        "nodes": nodes,
        "strict": ctx.attr.strict,
        "isolate": ctx.attr.isolate,
        "command": ctx.attr.command,
        "location": manifest.path,
    }))
    setup = 'source "$rf/%s"' % ctx.file.setup.short_path if ctx.file.setup else ""
    launcher = ctx.actions.declare_file(ctx.label.name + ".sh")
    ctx.actions.write(launcher, """#!/usr/bin/env bash
set -eu
rf="${RUNFILES_DIR:-$0.runfiles}/%s"
%s
exec node "$rf/%s" "$rf/%s" "$@"
""" % (ctx.workspace_name, setup, ctx.file._entry.short_path, manifest.short_path), is_executable = True)
    inputs = [manifest] + outputs.values()
    return [
        DefaultInfo(executable = launcher, runfiles = ctx.runfiles(files = ctx.files._runtime + ctx.files.setup + inputs)),
        OutputGroupInfo(dev_inputs = depset(inputs)),
    ]

dev_server = rule(
    implementation = _server,
    executable = True,
    doc = "Launch a command in a writable projection of the app target.",
    attrs = {
        "app": attr.label(mandatory = True, aspects = [dev_graph], doc = "The application target providing DevInfo or a supported JS/TS graph."),
        "root": attr.string(doc = "Workspace-relative application directory. Defaults to the workspace root."),
        "data": attr.label_list(allow_files = True, aspects = [generator_inputs], doc = "Additional tool inputs such as framework configuration."),
        "setup": attr.label(allow_single_file = True, doc = "Optional Bash environment setup sourced before launch."),
        "install": attr.label_list(allow_files = True, doc = "Package manifests, workspace files, patches and lockfile for the frozen install."),
        "command": attr.string_list(doc = "Executable followed by fixed arguments. Defaults to pnpm run dev for process and Next."),
        "adapter": attr.string(default = "process", values = ["process", "vite", "next"], doc = "Select the runtime integration. Vite uses its programmatic API."),
        "isolate": attr.bool(default = False, doc = "Require OS filesystem restrictions for installation and the development server."),
        "strict": attr.bool(default = False, doc = "Enforce direct imports for owned modules. Next and process require TypeScript."),
        "_entry": attr.label(default = Label("//runtime:main.mts"), allow_single_file = True),
        "_runtime": attr.label(default = Label("//runtime:files")),
    },
)
