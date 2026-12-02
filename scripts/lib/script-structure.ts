import { dirname, join } from 'node:path';
import * as ts from 'typescript/unstable/ast';
import { API } from 'typescript/unstable/sync';

const mainStatementLimit = 40;

function role(path: string) {
  if (path.startsWith('tests/')) return 'test';
  const directory = dirname(path);
  if (directory === 'scripts/lib' || directory === 'verifications/lib') return 'library';
  if (
    ['scripts/check.ts', 'scripts/discover.ts', 'verifications/verify.ts'].includes(path) ||
    ['scripts/setup', 'scripts/commands', 'scripts/container', 'verifications/scripts'].includes(
      directory,
    )
  )
    return 'executable';
  return 'misplaced';
}

// Only literal data can be evaluated before main. Inspect nested initializers too.
function fixedValue(node: ts.Expression): boolean {
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node)
  )
    return fixedValue(node.expression);
  if (ts.isArrayLiteralExpression(node)) return node.elements.every(fixedValue);
  if (ts.isObjectLiteralExpression(node))
    return node.properties.every(
      (property) =>
        ts.isPropertyAssignment(property) &&
        !ts.isComputedPropertyName(property.name) &&
        fixedValue(property.initializer),
    );
  if (ts.isPrefixUnaryExpression(node))
    return (
      (node.operator === ts.SyntaxKind.MinusToken || node.operator === ts.SyntaxKind.PlusToken) &&
      ts.isNumericLiteral(node.operand)
    );
  return (
    ts.isLiteralExpression(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword
  );
}

function directRun(node: ts.Statement): node is ts.IfStatement {
  return (
    ts.isIfStatement(node) &&
    !node.elseStatement &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'main' &&
    ts.isMetaProperty(node.expression.expression) &&
    node.expression.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.expression.expression.name.text === 'meta'
  );
}

function namedProperty(node: ts.Expression, object: string, property: string) {
  return (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === object &&
    node.name.text === property
  );
}

function assignsStatus(expression: ts.Expression): expression is ts.BinaryExpression {
  return (
    ts.isBinaryExpression(expression) &&
    expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    namedProperty(expression.left, 'process', 'exitCode')
  );
}

function callsMain(statement: ts.Statement, asyncMain: boolean) {
  if (!ts.isExpressionStatement(statement)) return false;
  let value = statement.expression;
  if (assignsStatus(value)) value = value.right;
  if (ts.isAwaitExpression(value)) value = value.expression;
  else if (asyncMain) return false;
  return (
    ts.isCallExpression(value) &&
    ts.isIdentifier(value.expression) &&
    value.expression.text === 'main' &&
    !value.arguments.length
  );
}

function handlesFailure(statement: ts.TryStatement) {
  const body = statement.catchClause?.block.statements;
  if (body?.length !== 2) return false;
  const [report, status] = body;
  return (
    ts.isExpressionStatement(report) &&
    ts.isCallExpression(report.expression) &&
    namedProperty(report.expression.expression, 'console', 'error') &&
    report.expression.arguments.length > 0 &&
    ts.isExpressionStatement(status) &&
    assignsStatus(status.expression) &&
    ts.isNumericLiteral(status.expression.right) &&
    status.expression.right.text === '1'
  );
}

function countStatements(body: ts.Block) {
  let count = 0;
  function visit(node: ts.Node) {
    if (ts.isStatement(node) && !ts.isBlock(node)) count++;
    node.forEachChild(visit);
  }
  visit(body);
  return count;
}

function checkFile(path: string, source: ts.SourceFile, executable: boolean) {
  const problems: string[] = [];
  function report(node: ts.Node, repair: string) {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    problems.push(`${path}:${line + 1}  ${repair}`);
  }

  const statements = source.statements;
  const last = statements.at(-1);
  const entry = statements.at(-2);
  let phase = 0;
  for (const statement of statements) {
    if (executable && directRun(statement)) {
      if (statement !== last)
        report(statement, 'Move the direct-run guard to the end of the file.');
      continue;
    }
    let position: number;
    if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) position = 0;
    else if (ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement))
      position = 1;
    else if (ts.isVariableStatement(statement)) {
      position = 1;
      for (const decl of statement.declarationList.declarations) {
        if (
          !(statement.declarationList.flags & ts.NodeFlags.Const) ||
          !ts.isIdentifier(decl.name) ||
          !decl.initializer ||
          !fixedValue(decl.initializer)
        )
          report(
            decl,
            'Keep only fixed literal constants at module scope. Move runtime initialization into a function.',
          );
      }
    } else if (ts.isFunctionDeclaration(statement)) position = 2;
    else {
      report(
        statement,
        executable
          ? 'Move module-scope work into main() or one of its helpers.'
          : 'Move module-scope work into an exported function or one of its helpers.',
      );
      continue;
    }
    if (position < phase)
      report(
        statement,
        'Order declarations as imports, types and fixed constants, then functions.',
      );
    phase = Math.max(phase, position);
  }
  if (!executable) return problems;
  if (!entry || !ts.isFunctionDeclaration(entry) || entry.name?.text !== 'main' || !entry.body) {
    report(
      entry ?? source,
      'Define function main() immediately before the final direct-run guard.',
    );
  } else {
    const count = countStatements(entry.body);
    if (count > mainStatementLimit)
      report(
        entry,
        `main contains ${count} statements (limit ${mainStatementLimit}). Extract a named workflow step into a local function.`,
      );
  }
  if (!last || !directRun(last)) {
    report(
      last ?? source,
      'End the executable with if (import.meta.main) and call main() inside it.',
    );
    return problems;
  }
  const body = ts.isBlock(last.thenStatement) ? last.thenStatement.statements : [];
  const handler = body[0];
  const asyncMain =
    !!entry &&
    ts.isFunctionDeclaration(entry) &&
    !!entry.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);
  if (
    body.length !== 1 ||
    !handler ||
    !ts.isTryStatement(handler) ||
    handler.finallyBlock ||
    handler.tryBlock.statements.length !== 1 ||
    !callsMain(handler.tryBlock.statements[0], asyncMain) ||
    !handlesFailure(handler)
  )
    report(
      last,
      'Call main() in try (await async main), then catch errors, print to console.error and set process.exitCode = 1.',
    );
  return problems;
}

export function checkScriptStructure(root: string, paths: string[]) {
  const api = new API({ cwd: root });
  try {
    const config = join(root, 'tsconfig.json');
    const snapshot = api.updateSnapshot({ openProjects: [config] });
    const project = snapshot.getProject(config);
    if (!project) throw new Error('Cannot open ' + config);
    return paths.flatMap((path) => {
      const kind = role(path);
      if (kind === 'test') return [];
      if (kind === 'misplaced')
        return [
          `${path}:1  Move the executable to scripts/setup, scripts/commands, scripts/container or verifications/scripts, or move an imported helper to lib/ under scripts/ or verifications/.`,
        ];
      const source = project.program.getSourceFile(join(root, path));
      if (!source) throw new Error('Cannot inspect ' + path + ' using ' + config);
      return checkFile(path, source, kind === 'executable');
    });
  } finally {
    api.close();
  }
}
