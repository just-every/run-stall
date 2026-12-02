import { glob, readFile } from 'node:fs/promises';
import ts from 'typescript';

const cap = 200;
const journeyFile = /^tests\/(?:runtime|clone-journey|ui\/(?:journey|[^/]+-journey))\.mjs$/;
// These modules run inside staff-journey.mjs and have no entry point of their own.
const journeyHelpers = new Set(['tests/ui/risk-journey.mjs', 'tests/ui/workflow-journey.mjs']);
const caseMethods = new Set(['test', 'it']);
const modifiers = new Set(['only', 'skip', 'todo']);

function countCases(source) {
  const callables = new Set();
  const namespaces = new Set();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== 'node:test') continue;
    const { name, namedBindings } = statement.importClause ?? {};
    if (name) {
      callables.add(name.text);
      namespaces.add(name.text);
    }
    if (namedBindings && ts.isNamespaceImport(namedBindings)) {
      namespaces.add(namedBindings.name.text);
    }
    if (namedBindings && ts.isNamedImports(namedBindings)) {
      for (const specifier of namedBindings.elements) {
        if (caseMethods.has((specifier.propertyName ?? specifier.name).text)) {
          callables.add(specifier.name.text);
        }
      }
    }
  }

  let count = 0;
  function visit(node, contexts) {
    if (ts.isCallExpression(node)) {
      let target = node.expression;
      if (ts.isPropertyAccessExpression(target) && modifiers.has(target.name.text)) {
        target = target.expression;
      }
      const direct = ts.isIdentifier(target) && callables.has(target.text);
      const method = ts.isPropertyAccessExpression(target) && ts.isIdentifier(target.expression) &&
        ((namespaces.has(target.expression.text) && caseMethods.has(target.name.text)) ||
          (contexts.has(target.expression.text) && target.name.text === 'test'));
      if (direct || method) {
        count++;
        const callback = node.arguments.at(-1);
        if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
          const context = callback.parameters[0]?.name;
          if (context && ts.isIdentifier(context)) {
            ts.forEachChild(node, child => visit(child, child === callback ? new Set([...contexts, context.text]) : contexts));
            return;
          }
        }
      }
    }
    ts.forEachChild(node, child => visit(child, contexts));
  }
  visit(source, new Set());
  return count;
}

let count = 0;
for await (const file of glob('tests/**/*.mjs')) {
  const source = ts.createSourceFile(file, await readFile(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const standalone = (journeyFile.test(file) && !journeyHelpers.has(file)) || file.endsWith('.test.mjs');
  count += countCases(source) || Number(standalone);
}

console.log(`Counted tests: ${count}`);
if (!process.argv.includes('--count') && count > cap) {
  throw Error(`${count} tests exceed the cap of ${cap}`);
}
