import { glob, readFile } from 'node:fs/promises';
import ts from 'typescript';
import { verificationPlan } from './verify-app.mjs';

const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const { scripts } = await readJson('package.json');
const plan = await verificationPlan();
// Demo acceptance runs its hosted check outside Verify.
const commands = [...plan.push, ...plan.nightly].flatMap(shard => shard.commands);
commands.push('node tests/ui/demo-journey.mjs');
const files = new Set();

for (const command of commands.flatMap(command => command.split('&&'))) {
  const script = command.trim().match(/^pnpm run (test:[\w-]+)$/);
  const invocation = script ? scripts[script[1]] : command;
  if (!invocation) throw Error(`Missing test script: ${script[1]}`);
  for (const path of invocation.match(/\btests\/[\w./*-]+\.mjs\b/g) ?? []) {
    if (path === 'tests/ui/real-home.mjs') continue;
    for await (const file of glob(path)) files.add(file);
  }
}

let count = 0;
for (const file of files) {
  const source = ts.createSourceFile(file, await readFile(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const nodeTestNames = new Set();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== 'node:test') continue;
    const { name, namedBindings } = statement.importClause ?? {};
    if (name) nodeTestNames.add(name.text);
    if (namedBindings && ts.isNamedImports(namedBindings)) {
      for (const specifier of namedBindings.elements) {
        if (['test', 'it'].includes((specifier.propertyName ?? specifier.name).text)) {
          nodeTestNames.add(specifier.name.text);
        }
      }
    }
  }
  if (!nodeTestNames.size) {
    count++; // One standalone journey, including any flow helpers it runs.
    continue;
  }
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const target = node.expression;
      const direct = ts.isIdentifier(target) && nodeTestNames.has(target.text);
      const modified = ts.isPropertyAccessExpression(target) &&
        ts.isIdentifier(target.expression) && nodeTestNames.has(target.expression.text) &&
        ['only', 'skip', 'todo'].includes(target.name.text);
      const nested = ts.isPropertyAccessExpression(target) && target.name.text === 'test' && node.arguments.length >= 2;
      if (direct || modified || nested) {
        count++;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

console.log(`Counted tests: ${count}`);
if (!process.argv.includes('--count')) {
  const budget = await readJson('test-budget.json');
  if (!Number.isSafeInteger(budget.cap) || budget.cap < 1 || budget.cap > 200) {
    throw Error('test-budget.json must set a cap from 1 to 200');
  }
  if (count > budget.cap) throw Error(`${count} tests exceed the cap of ${budget.cap}`);
  if (budget.count !== count) throw Error(`Update test-budget.json from ${budget.count} to ${count}`);
}
