// Shared by the source checker and the Turbopack loader. Type-only edges
// are validated in source but have no corresponding runtime resolution.
export function requests(ts, source, check) {
  // Bind a single file only when a require() call needs disambiguation.
  // A locally defined function named require is not the CommonJS loader.
  let symbols
  function localFunction(id) {
    if (!symbols) {
      const options = { noResolve: true, noLib: true, allowJs: true }
      const host = ts.createCompilerHost(options)
      host.getSourceFile = (file) => (file === source.fileName ? source : undefined)
      symbols = ts.createProgram([source.fileName], options, host).getTypeChecker()
    }
    const decl = symbols.getSymbolAtLocation(id)?.valueDeclaration
    if (!decl) return false
    if (ts.isFunctionDeclaration(decl)) return Boolean(decl.body)
    return (
      ts.isVariableDeclaration(decl) &&
      decl.initializer &&
      (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
    )
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const clause = node.importClause
      const bindings = clause?.namedBindings ?? node.exportClause
      const types =
        !clause?.name && bindings?.elements?.length && bindings.elements.every((e) => e.isTypeOnly)
      if (node.moduleSpecifier)
        check(node.moduleSpecifier, node.isTypeOnly || clause?.isTypeOnly || types)
    } else if (ts.isExternalModuleReference(node)) check(node.expression, node.parent.isTypeOnly)
    else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) &&
          node.expression.text === 'require' &&
          !localFunction(node.expression)))
    )
      check(node.arguments[0])
    ts.forEachChild(node, visit)
  }
  visit(source)
}
