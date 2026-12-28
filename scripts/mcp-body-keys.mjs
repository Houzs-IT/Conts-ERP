// The JSON body keys each write handler under functions/api reads, from its source (the TypeScript parser, no
// running). It follows the body into helper functions, in the same file or imported by a relative path. Where it
// meets something it cannot follow it says so (`unread`), so src/lib/mcpBodyKeys.test.mjs never passes it silently.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const FUNCTIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'functions');
/** Calls that only look at the body, or test its type: nothing is read through them. */
const HARMLESS = new Set(['Array.isArray', 'Boolean', 'isObj', 'isObject', 'isRecord']);

const parsed = new Map();
function parse(file) {
  if (!parsed.has(file)) {
    const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const fns = new Map(), imports = new Map();
    for (const s of src.statements) {
      if (ts.isFunctionDeclaration(s) && s.name) fns.set(s.name.text, s);
      else if (ts.isVariableStatement(s)) {
        for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer) fns.set(d.name.text, d.initializer);
      } else if (ts.isImportDeclaration(s) && s.moduleSpecifier.text.startsWith('.')) {
        const base = path.resolve(path.dirname(file), s.moduleSpecifier.text);
        const to = [`${base}.ts`, path.join(base, 'index.ts'), base].find(f => fs.existsSync(f) && fs.statSync(f).isFile());
        const named = s.importClause?.namedBindings;
        if (to && named && ts.isNamedImports(named)) for (const e of named.elements) imports.set(e.name.text, { file: to, name: (e.propertyName ?? e.name).text });
      }
    }
    parsed.set(file, { src, fns, imports });
  }
  return parsed.get(file);
}

function lookup(file, name) {
  const p = parse(file);
  if (p.fns.has(name)) return { file, node: p.fns.get(name) };
  const i = p.imports.get(name);
  return i ? lookup(i.file, i.name) : null;
}

const isFn = n => ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n);
const walk = (node, visit) => { visit(node); ts.forEachChild(node, c => walk(c, visit)); };
/** `await x`, `x as T`, `(x)`, `x!`, `x ?? {}`, `x || null` are all still x. */
function outer(n) {
  const p = n.parent;
  if (ts.isAwaitExpression(p) || ts.isAsExpression(p) || ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p)) return outer(p);
  if (ts.isBinaryExpression(p) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(p.operatorToken.kind)) return outer(p);
  if (ts.isConditionalExpression(p) && p.condition !== n) return outer(p);
  // request.json().catch(...) is still the body.
  if (ts.isPropertyAccessExpression(p) && p.name.text === 'catch' && ts.isCallExpression(p.parent)) return outer(p.parent);
  return n;
}
const isBodyRead = n => ts.isCallExpression(n) && (
  (ts.isPropertyAccessExpression(n.expression) && ['json', 'formData'].includes(n.expression.name.text) && /(^|\.)request(\.clone\(\))?$/.test(n.expression.expression.getText()))
  || (ts.isIdentifier(n.expression) && n.expression.text === 'readJson'));

const bare = n => (ts.isAsExpression(n) || ts.isParenthesizedExpression(n) || ts.isSatisfiesExpression(n) ? bare(n.expression) : n);
/** The declaration of a name, looked for outwards from `at`, then in the module and its imports. */
function valueOf(at, name, file) {
  for (let s = at; s.parent; s = s.parent) {
    if (ts.isForOfStatement(s) && ts.isVariableDeclarationList(s.initializer) && s.initializer.declarations[0].name.getText() === name) return { each: s.expression, file };
    if (isFn(s) && s.parameters.some(x => x.name.getText() === name) && ts.isCallExpression(s.parent) && ts.isPropertyAccessExpression(s.parent.expression)) return { each: s.parent.expression.expression, file };
    // A parameter of a local helper: whatever its callers write there (`setStr('email', 'email')`).
    const at2 = isFn(s) ? s.parameters.findIndex(x => x.name.getText() === name) : -1;
    const fname = at2 < 0 ? null : ts.isFunctionDeclaration(s) ? s.name?.text : ts.isVariableDeclaration(s.parent) ? s.parent.name.getText() : null;
    if (fname) {
      const passed = [];
      walk(s.getSourceFile(), c => { if (ts.isCallExpression(c) && c.expression.getText() === fname) passed.push(c.arguments[at2]); });
      return passed.length && passed.every(Boolean) ? { passed, file } : null;
    }
    if (ts.isBlock(s)) for (const st of s.statements) if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (d.name.getText() === name && d.initializer) return { is: d.initializer, file };
  }
  const top = lookup(file, name);
  return top ? { is: top.node, file: top.file } : null;
}
/** The fixed list of items an array expression holds, or null. */
function itemsOf(n, file) {
  n = bare(n);
  if (ts.isArrayLiteralExpression(n)) {
    const out = [];
    for (const e of n.elements) {
      if (!ts.isSpreadElement(e)) out.push({ node: e, file });
      else { const more = itemsOf(e.expression, file); if (!more) return null; out.push(...more); }
    }
    return out;
  }
  if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'filter') return itemsOf(n.expression.expression, file);
  if (ts.isIdentifier(n)) { const v = valueOf(n, n.text, file); return v?.is ? itemsOf(v.is, v.file) : null; }
  return null;
}
/** The names a computed key can be, when they are written out in the source (`for (const k of ['a', 'b']) body[k]`). */
function namesOf(n, file) {
  n = bare(n);
  if (ts.isStringLiteralLike(n)) return [n.text];
  const prop = ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) ? n.name.text : null;
  const id = prop ? n.expression : ts.isIdentifier(n) ? n : null;
  const v = id && valueOf(id, id.text, file);
  if (!v) return null;
  if (v.passed) {
    const all = prop ? [null] : v.passed.map(a => namesOf(a, v.file));
    return all.every(Boolean) ? all.flat() : null;
  }
  if (v.is) return prop ? null : namesOf(v.is, v.file);
  const items = itemsOf(v.each, v.file);
  if (!items) return null;
  const out = items.map(({ node }) => {
    const e = bare(node);
    if (!prop) return ts.isStringLiteralLike(e) ? e.text : null;
    const f = ts.isObjectLiteralExpression(e) && e.properties.find(x => x.name?.getText() === prop);
    return f && ts.isPropertyAssignment(f) && ts.isStringLiteralLike(f.initializer) ? f.initializer.text : null;
  });
  return out.every(x => x !== null) ? out : null;
}
/** The field names of a zod object schema, or null. */
function schemaKeys(n, file) {
  n = bare(n);
  if (ts.isIdentifier(n)) { const v = valueOf(n, n.text, file); return v?.is ? schemaKeys(v.is, v.file) : null; }
  if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return null;
  const name = n.expression.name.text, on = n.expression.expression, arg = n.arguments[0];
  if (on.getText() === 'z') {
    if (['object', 'strictObject', 'looseObject'].includes(name)) return objectKeys(arg, file);
    if (name !== 'union' && name !== 'discriminatedUnion') return null;
    const list = n.arguments[n.arguments.length - 1];
    const all = ts.isArrayLiteralExpression(list) ? list.elements.map(e => schemaKeys(e, file)) : [null];
    return all.every(Boolean) ? all.flat() : null;
  }
  const base = schemaKeys(on, file);
  if (!base) return null;
  if (name === 'extend') { const more = objectKeys(arg, file); return more ? [...base, ...more] : null; }
  return ['merge', 'and', 'or', 'pick', 'omit', 'transform', 'pipe'].includes(name) ? null : base;
}
function objectKeys(o, file) {
  if (!o || !ts.isObjectLiteralExpression(o)) return null;
  const out = [];
  for (const p of o.properties) {
    if (!ts.isSpreadAssignment(p)) { out.push(p.name.getText().replace(/['"]/g, '')); continue; }
    const from = ts.isPropertyAccessExpression(p.expression) && p.expression.name.text === 'shape' ? schemaKeys(p.expression.expression, file) : null;
    if (!from) return null;
    out.push(...from);
  }
  return out;
}

function keysOfPattern(pattern, out, where) {
  for (const el of pattern.elements) {
    if (el.dotDotDotToken) { out.unread.add(`${where}: keeps the rest of the body as one object`); continue; }
    const k = el.propertyName ?? el.name;
    if (ts.isIdentifier(k) || ts.isStringLiteral(k)) out.keys.add(k.text);
    else out.unread.add(`${where}: takes a computed key out of the body`);
  }
}

/** One use of the body (an expression that is the body itself, after `outer`). */
function use(expr, file, out, seen) {
  const p = expr.parent;
  const where = `${path.basename(file)}: ${p.getText().replace(/\s+/g, ' ').slice(0, 80)}`;
  if (ts.isPropertyAccessExpression(p) && p.expression === expr) {
    const call = ts.isCallExpression(p.parent) && p.parent.expression === p ? p.parent : null;
    // A form: the field is the argument, not the method name.
    if (call && ['get', 'getAll', 'has'].includes(p.name.text) && call.arguments[0] && ts.isStringLiteralLike(call.arguments[0])) out.keys.add(call.arguments[0].text);
    else if (call) out.unread.add(where);
    else out.keys.add(p.name.text);
  }
  else if (ts.isElementAccessExpression(p) && p.expression === expr) {
    const names = namesOf(p.argumentExpression, file);
    if (names) names.forEach(k => out.keys.add(k));
    else out.unread.add(where);
  } else if (ts.isVariableDeclaration(p) && p.initializer === expr) {
    if (ts.isObjectBindingPattern(p.name)) keysOfPattern(p.name, out, where);
    else if (ts.isIdentifier(p.name)) follow(p.name, p, file, out, seen);
    else out.unread.add(where);
  } else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InKeyword && p.right === expr) {
    const names = namesOf(p.left, file);
    if (names) names.forEach(k => out.keys.add(k));
    else out.unread.add(where);
  } else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.right === expr && ts.isIdentifier(p.left)) {
    follow(p.left, p, file, out, seen);
  } else if (ts.isCallExpression(p) && p.arguments.includes(expr) && ts.isPropertyAccessExpression(p.expression) && ['parse', 'safeParse'].includes(p.expression.name.text)) {
    const keys = schemaKeys(p.expression.expression, file);
    if (keys) keys.forEach(k => out.keys.add(k));
    else out.unread.add(where);
  } else if (ts.isPropertyAssignment(p) && p.initializer === expr && p.name.getText() === 'after') {
    // Written to the change history as it was sent: no field is read.
  } else if (ts.isCallExpression(p) && p.arguments.includes(expr)) {
    into(p, p.arguments.indexOf(expr), file, out, seen, where);
  } else if (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === expr) || ts.isSpreadAssignment(p) || ts.isSpreadElement(p)
    || ts.isShorthandPropertyAssignment(p) || (ts.isPropertyAssignment(p) && p.initializer === expr)) {
    out.unread.add(where);
  }
  // Anything else (!body, typeof body, body === null, if (body)) reads no key.
}

/** The body passed to a function: read that function's parameter the same way. */
function into(call, index, file, out, seen, where) {
  const callee = call.expression.getText();
  if (HARMLESS.has(callee)) return;
  const found = ts.isIdentifier(call.expression) ? lookup(file, callee) : null;
  const param = found && isFn(found.node) ? found.node.parameters[index] : null;
  if (!param) { out.unread.add(where); return; }
  const key = `${found.file}#${callee}#${index}`;
  if (seen.has(key)) return;
  seen.add(key);
  if (ts.isObjectBindingPattern(param.name)) keysOfPattern(param.name, out, where);
  else follow(param.name, found.node, found.file, out, seen);
}

/** Every use of the variable `name` within the function (or module) that declares it. */
function follow(name, declaration, file, out, seen) {
  let scope = declaration;
  while (scope.parent && !isFn(scope)) scope = scope.parent;
  walk(scope, n => {
    if (!ts.isIdentifier(n) || n.text !== name.text || n === name) return;
    // A helper's own parameter of the same name (`sort((a, b) => ...)`) is not the body.
    for (let s = n.parent; s && s !== scope; s = s.parent) if (isFn(s) && s.parameters.some(x => x.name.getText() === name.text)) return;
    const p = n.parent;
    // Another thing with the same name: a property, a type, a new declaration, the target of an assignment.
    if ((ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n) || ts.isTypeNode(p)
      || (ts.isVariableDeclaration(p) && p.name === n) || (ts.isParameter(p) && p.name === n) || (ts.isBindingElement(p))
      || (ts.isPropertySignature(p)) || (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.left === n)) return;
    use(outer(n), file, out, seen);
  });
}

/** { keys, unread } for one exported handler (`file` is relative to functions/). */
export function bodyKeysRead(file, handler) {
  const full = path.join(FUNCTIONS, file);
  const out = { keys: new Set(), unread: new Set() };
  const seen = new Set();
  const visited = new Set();
  const scan = (f, node) => {
    if (visited.has(node)) return;
    visited.add(node);
    walk(node, n => {
      if (isBodyRead(n)) use(outer(n), f, out, seen);
      if (ts.isPropertyAccessExpression(n) && ['text', 'arrayBuffer', 'blob', 'body'].includes(n.name.text)
        && /(^|\.)request(\.clone\(\))?$/.test(n.expression.getText())) out.unread.add(`${path.basename(f)}: takes the body whole (request.${n.name.text})`);
      // Helpers that may read the request themselves, and handlers made by another function.
      if (ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) {
        const found = lookup(f, n.text);
        if (found && isFn(found.node) && found.node !== node) scan(found.file, found.node);
      }
    });
  };
  const start = lookup(full, handler);
  if (!start) out.unread.add(`${file}: ${handler} not found`);
  else scan(start.file, start.node);
  return { keys: [...out.keys].sort(), unread: [...out.unread] };
}
