import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, walk, read, runCheck } from './_lib.mjs';

function loadTypeScript() {
  try {
    return createRequire(import.meta.url)('typescript');
  } catch (loadError) {
    if (loadError.code !== 'MODULE_NOT_FOUND') throw loadError;
    return createRequire(path.join(process.cwd(), 'package.json'))('typescript');
  }
}
const ts = loadTypeScript();

const SERVER_DIR = 'engine/backend/src/';
const SCREEN_DIR = 'engine/frontend/src/';
const TEST_FILE = /\.(test|spec)\.[tj]sx?$|\/(__tests__|tests?|test-support)\/|\.d\.ts$/;

const sentencesSource = read(`${SCREEN_DIR}lib/error-sentences.ts`);
const fieldKeySource = /^const FIELD_KEY = \/(.+)\/g;$/m.exec(sentencesSource)?.[1];
if (!fieldKeySource) throw new Error('plain-errors: FIELD_KEY was not found in error-sentences.ts');
const FIELD_KEY = new RegExp(fieldKeySource);
const PROGRAMMER_WORDS = /\bundefined\b|\binteger\b|\binvalid id\b|\bmust be one of\b/i;
const EMAIL_OR_URL = /\S+@\S+|https?:\/\/\S+/g;
const VARIABLE_GAP = ' \u2026 ';

const MESSAGE_KEYS = new Set(['error', 'message', 'reason']);
const SCREEN_TEXT_KEYS = new Set(['title', 'body', 'description']);
const MESSAGE_SETTER = /^set\w*(Err|Error|Msg|Message|Notice|Toast|Flash|Warning|Failure)/;
const SAFE_WRAPPERS = new Set(['userErrorText', 'plainFieldWords']);

const unwrap = (node) =>
  ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) ? unwrap(node.expression) : node;

const keyName = (property) =>
  property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ? property.name.text : '';

function fixedTexts(node) {
  const value = unwrap(node);
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return [value.text];
  if (ts.isTemplateExpression(value)) return [[value.head.text, ...value.templateSpans.map((span) => span.literal.text)].join(VARIABLE_GAP)];
  if (ts.isConditionalExpression(value)) return [...fixedTexts(value.whenTrue), ...fixedTexts(value.whenFalse)];
  if (!ts.isBinaryExpression(value)) return [];
  if (value.operatorToken.kind !== ts.SyntaxKind.PlusToken) return [...fixedTexts(value.left), ...fixedTexts(value.right)];
  return [[value.left, value.right].map((side) => fixedTexts(side).join(VARIABLE_GAP) || VARIABLE_GAP).join('')];
}

function isDeveloperSentence(text) {
  const words = text.replaceAll(VARIABLE_GAP.trim(), ' ').trim();
  if (!/\S\s+\S/.test(words)) return false;
  return FIELD_KEY.test(text.replace(EMAIL_OR_URL, ' ')) || PROGRAMMER_WORDS.test(text);
}

function isJsonResponse(node) {
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'json' &&
    ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'c';
}

function isReturnedMessageObject(node) {
  let parent = node.parent;
  while (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent)) parent = parent.parent;
  const isReturned = ts.isReturnStatement(parent) || (ts.isArrowFunction(parent) && unwrap(parent.body) === node);
  return isReturned && node.properties.some((property) => ['error', 'message'].includes(keyName(property)));
}

function serverHits(source, report) {
  const visit = (node, isInResponse) => {
    if (ts.isObjectLiteralExpression(node) && (isInResponse || isReturnedMessageObject(node))) {
      for (const property of node.properties) {
        if (!ts.isPropertyAssignment(property) || !MESSAGE_KEYS.has(keyName(property))) continue;
        if (fixedTexts(property.initializer).some(isDeveloperSentence)) {
          report(property.initializer, 'error message uses developer wording: say it in plain words');
        }
      }
    }
    const isResponseArgument = isJsonResponse(node);
    ts.forEachChild(node, (child) => visit(child, isInResponse || (isResponseArgument && child === node.arguments[0])));
  };
  visit(source, false);
}

function messageOwner(node) {
  const value = unwrap(node);
  return ts.isPropertyAccessExpression(value) && value.name.text === 'message' ? unwrap(value.expression).getText() : null;
}

function isRawErrorPaste(node) {
  if (ts.isConditionalExpression(node)) {
    const test = unwrap(node.condition);
    if (!ts.isBinaryExpression(test) || test.operatorToken.kind !== ts.SyntaxKind.InstanceOfKeyword) return false;
    const errorName = unwrap(test.left).getText();
    const fallback = unwrap(node.whenFalse);
    return messageOwner(node.whenTrue) === errorName && ts.isCallExpression(fallback) &&
      fallback.expression.getText() === 'String' && fallback.arguments[0]?.getText() === errorName;
  }
  if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.BarBarToken) return false;
  return messageOwner(node.left) === unwrap(node.right).getText();
}

function isShownCall(call) {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return ['toast', 'notify', 'alert'].includes(callee.text) || MESSAGE_SETTER.test(callee.text);
  if (!ts.isPropertyAccessExpression(callee)) return false;
  const owner = callee.expression.getText();
  return /(^|\.)(toast|notify)\??$/i.test(owner) || ['notify', 'alert'].includes(callee.name.text) || MESSAGE_SETTER.test(callee.name.text);
}

function isShownToPeople(node) {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isFunctionLike(parent)) return false;
    if (ts.isJsxExpression(parent) || ts.isJsxAttribute(parent)) return true;
    if (ts.isPropertyAssignment(parent) && SCREEN_TEXT_KEYS.has(keyName(parent))) return true;
    if (ts.isCallExpression(parent) && child !== parent.expression) {
      if (SAFE_WRAPPERS.has(parent.expression.getText())) return false;
      if (isShownCall(parent)) return true;
    }
  }
  return false;
}

function screenHits(source, report) {
  const visit = (node) => {
    if (isRawErrorPaste(node) && isShownToPeople(node)) report(node, 'screen shows a raw error: use userErrorText(error, fallback)');
    ts.forEachChild(node, visit);
  };
  visit(source);
}

const OK_MARK = /plain-errors-ok:\s*(.{10,})/;

export function messageHits(text, rel) {
  const scanRule = rel.startsWith(SERVER_DIR) ? serverHits : rel.startsWith(SCREEN_DIR) ? screenHits : null;
  if (!scanRule || TEST_FILE.test(rel)) return [];
  const source = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = text.split('\n');
  const hits = [];
  scanRule(source, (node, msg) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart()).line;
    if (OK_MARK.test(lines[line]) || OK_MARK.test(lines[line - 1] ?? '')) return;
    hits.push({ line: line + 1, msg, text: lines[line].trim().slice(0, 160) });
  });
  return hits;
}

const RATCHET_SAMPLE = `${SERVER_DIR}ratchet-sample.ts`;

export const LEFTOVERS = {
  'engine/backend/src/conts/mcp/all-pages.ts': 1,
  'engine/backend/src/conts/mcp/help/help.ts': 2,
  'engine/backend/src/conts/mcp/routes.ts': 1,
  'engine/backend/src/lib/mail-reply-guard.ts': 2,
  'engine/backend/src/routes/agent-console.ts': 1,
  'engine/backend/src/routes/branding.ts': 1,
  'engine/backend/src/routes/projects.ts': 1,
  'engine/backend/src/routes/udf.ts': 2,
  'engine/backend/src/scm/lib/derive-do-so-item-id.ts': 1,
  'engine/backend/src/scm/lib/tripLocation.ts': 2,
  'engine/backend/src/scm/routes/accounting-bank-config.ts': 1,
  'engine/backend/src/scm/routes/accounting.ts': 2,
  'engine/backend/src/scm/routes/autocount-outbox.ts': 1,
  'engine/backend/src/scm/routes/autocount-relink.ts': 1,
  'engine/backend/src/scm/routes/delivery-job-progress.ts': 1,
  'engine/backend/src/scm/routes/delivery-rate-cards.ts': 1,
  'engine/backend/src/scm/routes/delivery-zones.ts': 2,
  'engine/backend/src/scm/routes/fleet-maintenance.ts': 1,
  'engine/backend/src/scm/routes/mfg-products.ts': 1,
  'engine/backend/src/scm/routes/mfg-purchase-orders.ts': 1,
  'engine/backend/src/scm/routes/reports.ts': 1,
  'engine/backend/src/scm/routes/suppliers.ts': 1,
  'engine/backend/src/services/agents/procurement-execute.ts': 1,
  'engine/backend/src/services/announcementApproval.ts': 1,
  'engine/backend/src/services/positionPolicyRows.ts': 3,
};

function ratchetedHits(text, rel) {
  const hits = messageHits(text, rel);
  const allowed = rel === RATCHET_SAMPLE ? 1 : LEFTOVERS[rel] ?? 0;
  if (hits.length === allowed) return [];
  if (hits.length < allowed) {
    return [{ line: 0, msg: `allowed count is stale: ${hits.length} found, ${allowed} allowed. Lower it in scripts/checks/plain-errors.mjs` }];
  }
  return hits.map((hit) => ({ ...hit, msg: `${hit.msg} (${hits.length} found, ${allowed} allowed)` }));
}

function scannedFiles() {
  const missing = Object.keys(LEFTOVERS).filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
  if (missing.length) throw new Error(`plain-errors: LEFTOVERS names files that are gone: ${missing.join(', ')}`);
  return [...walk(SERVER_DIR), ...walk(SCREEN_DIR)].filter((rel) => !TEST_FILE.test(rel));
}

const server = (body) => ({ path: `${SERVER_DIR}sample.ts`, text: body });
const screen = (body) => ({ path: `${SCREEN_DIR}sample.tsx`, text: body });
const RAW = 'e instanceof Error ? e.message : String(e)';
const BAD_REPLY = "return c.json({ error: 'customerName is required' }, 400);";

export const def = {
  name: 'plain-errors',
  rule: 'error messages use plain words, and screens never paste a raw error',
  files: scannedFiles,
  scan: ratchetedHits,
  selfTest: {
    bad: [
      server(BAD_REPLY),
      server("return c.json({ error: 'bad_input', message: `qty_sen must be a number for ${code}` }, 400);"),
      server("return c.json({ reason: 'Invalid ID supplied' }, 400);"),
      server("return { ok: false, error: isNew ? 'Value must be one of these' : 'ok' };"),
      server("const check = () => ({ message: 'Line total must be an integer' });"),
      screen(`toast.error(${RAW});`),
      screen(`setFormError(\`Save failed: \${${RAW}}\`);`),
      screen('const view = <p>{e?.message || e}</p>;'),
      screen('toast?.error(`Failed: ${(e as Failure)?.message || e}`);'),
      screen(`notify({ title: 'Not saved', body: ${RAW} });`),
      { path: RATCHET_SAMPLE, text: '' },
      { path: RATCHET_SAMPLE, text: `${BAD_REPLY}\n${BAD_REPLY}` },
    ],
    good: [
      server("return c.json({ error: 'customer_name_required' }, 400);"),
      server("return c.json({ error: 'Item ' + code + 'Name is missing' }, 400);"),
      server("return c.json({ error: `${item_code}: choose a supplier.` }, 400);"),
      server("return c.json({ error: 'Write to someName@example.com or open https://example.com/someName first.' }, 400);"),
      server("log({ message: 'customerName is required' });"),
      server(`// plain-errors-ok: the import file fixes this column name\n${BAD_REPLY}`),
      screen(`console.error(${RAW});`),
      screen(`const view = <Button onClick={() => { console.log(${RAW}); }} />;`),
      screen(`toast.error(userErrorText(${RAW}, 'Try again.'));`),
      screen("toast.error(userErrorText(e, 'Try again.'));"),
      { path: RATCHET_SAMPLE, text: BAD_REPLY },
    ],
  },
};

function printCounts() {
  const counts = scannedFiles().map((rel) => [rel, messageHits(read(rel), rel).length]).filter(([, count]) => count);
  console.log(`export const LEFTOVERS = {\n${counts.map(([rel, count]) => `  '${rel}': ${count},`).join('\n')}\n};`);
  for (const [label, dir] of [['server', SERVER_DIR], ['screen', SCREEN_DIR]]) {
    const ofRule = counts.filter(([rel]) => rel.startsWith(dir));
    console.log(`${label}: ${ofRule.reduce((sum, [, count]) => sum + count, 0)} in ${ofRule.length} files`);
  }
  counts.sort((left, right) => right[1] - left[1]).slice(0, 10).forEach(([rel, count]) => console.log(`${count}  ${rel}`));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(ROOT, 'scripts/checks/plain-errors.mjs')) {
  if (process.argv.includes('--counts')) printCounts();
  else process.exit(runCheck(def) ? 1 : 0);
}
