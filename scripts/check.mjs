#!/usr/bin/env node
// Checks the Markdown in this repository. No dependencies: `npm test`.
//
// 1. Every relative link [text](path) or [text](path#anchor) points to a file
//    that exists, and the #anchor matches a heading in that file
//    (GitHub-style heading slugs).
// 2. Every <details> has a matching </details>, they are not nested, and each
//    one contains a <summary>.
// 3. In chapters, every numbered question (### 1. ...) has exactly one answer,
//    numbering starts at 1 without gaps, and no question title is used twice
//    anywhere in the repository.
// 4. Every ```js run code block is executed with Node and its output is
//    compared with the expected output written in the block's comments:
//
//      console.log(typeof null); // → object      (one line per `// →` comment)
//
//    or, when the order of the output matters more than the source order:
//
//      // Output:
//      // first line
//      // second line
//
//    ```js run runs the block as a CommonJS script (sloppy mode is available);
//    ```js run module runs it as an ES module (strict mode, top-level await).
//
// 5. Every openapi/*.json file parses as JSON (and therefore as YAML 1.2) and
//    passes structural checks for an OpenAPI 3.1 document: required fields,
//    operations with responses, valid status code keys, unique operationIds,
//    declared path parameters, resolvable $refs, known security schemes and
//    `required` properties that exist.
//
// Fenced code blocks and inline code are ignored for checks 1 to 3.

import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const IGNORED_DIRS = new Set(['node_modules', '.git']);
const RUN_TIMEOUT_MS = 10_000;
const CONCURRENCY = 8;

async function findMarkdown(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) out.push(...(await findMarkdown(join(dir, entry.name))));
    } else if (entry.name.toLowerCase().endsWith('.md')) {
      out.push(join(dir, entry.name));
    }
  }
  return out.sort();
}

/** Splits Markdown into prose lines (code blanked out) and fenced code blocks. */
function parseMarkdown(markdown) {
  const lines = markdown.split('\n');
  const blocks = [];
  let fence = null;
  let current = null;
  const prose = lines.map((line, index) => {
    const marker = line.match(/^\s*(```+|~~~+)\s*(.*)$/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && marker[2] === '') {
        fence = null;
        blocks.push(current);
        current = null;
      } else {
        current.lines.push(line);
      }
      return '';
    }
    if (marker) {
      fence = marker[1];
      current = { info: marker[2].trim(), line: index + 1, lines: [] };
      return '';
    }
    return line.replace(/(`+)[\s\S]*?\1/g, '');
  });
  return { prose, blocks, unclosedFence: fence !== null };
}

/** GitHub-style heading slug. */
function slugify(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replace(/ /g, '-');
}

/** Headings outside code fences: [{ level, text, line }]. */
function headings(markdown) {
  const out = [];
  let fence = null;
  markdown.split('\n').forEach((line, index) => {
    const marker = line.match(/^\s*(```+|~~~+)/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      return;
    }
    if (marker) {
      fence = marker[1];
      return;
    }
    const match = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (match) out.push({ level: match[1].length, text: match[2], line: index + 1 });
  });
  return out;
}

function headingSlugs(markdown) {
  const slugs = new Set();
  const seen = new Map();
  for (const { text: raw } of headings(markdown)) {
    // Inline code keeps its text in the slug; links keep their label.
    const text = raw.replace(/`([^`]*)`/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    const base = slugify(text);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    slugs.add(count === 0 ? base : `${base}-${count}`);
  }
  return slugs;
}

/** Reads the expected output from the comments of a runnable block. */
function expectedOutput(code) {
  const lines = code.split('\n');
  const outputStart = lines.findIndex((line) => /^\s*\/\/\s*Output:\s*$/.test(line));
  const inline = [];
  for (const line of lines) {
    const match = line.match(/\/\/ → ?(.*)$/);
    if (match) inline.push(match[1].trimEnd());
  }
  if (outputStart !== -1) {
    if (inline.length) return { error: 'uses both `// →` comments and an `// Output:` block' };
    const expected = [];
    for (const line of lines.slice(outputStart + 1)) {
      const match = line.match(/^\s*\/\/ ?(.*)$/);
      if (!match) break;
      expected.push(match[1].trimEnd());
    }
    return { expected };
  }
  if (!inline.length) return { error: 'has no expected output (`// →` comments or an `// Output:` block)' };
  return { expected: inline };
}

function runNode(file, cwd) {
  return new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [file],
      { cwd, timeout: RUN_TIMEOUT_MS, windowsHide: true, env: { ...process.env, NODE_NO_WARNINGS: '1' } },
      (error, stdout, stderr) => resolvePromise({ error, stdout, stderr }),
    );
  });
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

const files = await findMarkdown(root);
const sources = new Map();
for (const file of files) sources.set(file, (await readFile(file, 'utf8')).replace(/\r\n/g, '\n'));

const slugCache = new Map();
async function slugsFor(file) {
  if (!slugCache.has(file)) {
    const source = sources.get(file) ?? (await readFile(file, 'utf8')).replace(/\r\n/g, '\n');
    slugCache.set(file, headingSlugs(source));
  }
  return slugCache.get(file);
}

const problems = [];
let linkCount = 0;
let detailsCount = 0;
const questionCounts = [];
const questionTitles = new Map();
const runnable = [];

for (const file of files) {
  const rel = relative(root, file).replaceAll('\\', '/');
  const source = sources.get(file);
  const { prose: lines, blocks, unclosedFence } = parseMarkdown(source);
  if (unclosedFence) problems.push(`${rel}: a fenced code block is never closed`);

  // 1. Relative links
  const linkRe = /!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
  for (let i = 0; i < lines.length; i += 1) {
    for (const match of lines[i].matchAll(linkRe)) {
      const target = match[1];
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue; // http:, mailto:, ...
      linkCount += 1;
      const [pathPart, anchor] = target.split('#');
      const targetFile = pathPart ? resolve(dirname(file), decodeURIComponent(pathPart)) : file;
      const info = await stat(targetFile).catch(() => null);
      if (!info) {
        problems.push(`${rel}:${i + 1}: broken link "${target}" (file not found)`);
        continue;
      }
      if (anchor !== undefined && info.isFile() && targetFile.toLowerCase().endsWith('.md')) {
        const slugs = await slugsFor(targetFile);
        if (!slugs.has(decodeURIComponent(anchor).toLowerCase())) {
          problems.push(`${rel}:${i + 1}: broken anchor "#${anchor}" in "${target}"`);
        }
      }
    }
  }

  // 2. <details> balance
  const tagRe = /<(\/?)(details|summary)\b[^>]*>/gi;
  let open = null;
  let sawSummary = false;
  let fileDetails = 0;
  for (let i = 0; i < lines.length; i += 1) {
    for (const match of lines[i].matchAll(tagRe)) {
      const closing = match[1] === '/';
      const tag = match[2].toLowerCase();
      if (tag === 'details' && !closing) {
        if (open) problems.push(`${rel}:${i + 1}: <details> opened before the one on line ${open} was closed`);
        open = i + 1;
        sawSummary = false;
        detailsCount += 1;
        fileDetails += 1;
      } else if (tag === 'details' && closing) {
        if (!open) problems.push(`${rel}:${i + 1}: </details> without an opening <details>`);
        else if (!sawSummary) problems.push(`${rel}:${open}: <details> has no <summary>`);
        open = null;
      } else if (tag === 'summary' && !closing) {
        if (!open) problems.push(`${rel}:${i + 1}: <summary> outside <details>`);
        sawSummary = true;
      }
    }
  }
  if (open) problems.push(`${rel}:${open}: <details> is never closed`);

  // 3. Numbered questions: one answer each, sequential, unique titles
  const questions = headings(source).filter((h) => h.level === 3 && /^\d+\.\s/.test(h.text));
  if (questions.length) {
    questionCounts.push([rel, questions.length]);
    if (fileDetails !== questions.length) {
      problems.push(`${rel}: ${questions.length} numbered questions but ${fileDetails} <details> answers`);
    }
    questions.forEach((q, index) => {
      const number = Number(q.text.match(/^(\d+)\./)[1]);
      if (number !== index + 1) problems.push(`${rel}:${q.line}: question numbered ${number}, expected ${index + 1}`);
      const title = q.text
        .replace(/^\d+\.\s+/, '')
        .replace(/\s+`(Junior|Mid|Senior|Lead)`$/, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
      const where = `${rel}:${q.line}`;
      if (questionTitles.has(title)) problems.push(`${where}: duplicate question title (also at ${questionTitles.get(title)})`);
      else questionTitles.set(title, where);
    });
  }

  // 4. Collect runnable code blocks
  for (const block of blocks) {
    const words = block.info.split(/\s+/);
    if (!['js', 'javascript'].includes(words[0]) || !words.includes('run')) continue;
    runnable.push({ rel, line: block.line, module: words.includes('module'), code: block.lines.join('\n') });
  }
}

// 4. Execute runnable blocks
const workDir = await mkdtemp(join(tmpdir(), 'guide-check-'));
let passed = 0;
try {
  await mapLimit(runnable, CONCURRENCY, async (block, index) => {
    const where = `${block.rel}:${block.line}`;
    const parsed = expectedOutput(block.code);
    if (parsed.error) {
      problems.push(`${where}: runnable block ${parsed.error}`);
      return;
    }
    const file = join(workDir, `example-${index}.${block.module ? 'mjs' : 'cjs'}`);
    await writeFile(file, block.code);
    const { error, stdout, stderr } = await runNode(file, workDir);
    if (error) {
      const reason = error.killed ? `timed out after ${RUN_TIMEOUT_MS} ms` : `exited with code ${error.code}`;
      problems.push(`${where}: runnable block ${reason}\n      ${stderr.trim().split('\n').slice(0, 6).join('\n      ')}`);
      return;
    }
    const actual = stdout.replace(/\r\n/g, '\n').split('\n').map((line) => line.trimEnd());
    while (actual.length && actual[actual.length - 1] === '') actual.pop();
    const expected = parsed.expected;
    if (actual.length !== expected.length || actual.some((line, i) => line !== expected[i])) {
      const diff = [];
      for (let i = 0; i < Math.max(actual.length, expected.length); i += 1) {
        const mark = actual[i] === expected[i] ? ' ' : '!';
        diff.push(`${mark} expected: ${expected[i] ?? '(nothing)'}  |  actual: ${actual[i] ?? '(nothing)'}`);
      }
      problems.push(`${where}: output does not match the comments\n      ${diff.join('\n      ')}`);
      return;
    }
    passed += 1;
  });
} finally {
  await rm(workDir, { recursive: true, force: true });
}

// 5. OpenAPI documents
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

function resolvePointer(doc, ref) {
  if (!ref.startsWith('#/')) return { external: true };
  let node = doc;
  for (const raw of ref.slice(2).split('/')) {
    const key = decodeURIComponent(raw).replaceAll('~1', '/').replaceAll('~0', '~');
    if (node === null || typeof node !== 'object' || !(key in node)) return { found: false };
    node = node[key];
  }
  return { found: true, node };
}

function deref(doc, value) {
  let current = value;
  for (let i = 0; i < 20 && current && typeof current === 'object' && typeof current.$ref === 'string'; i += 1) {
    const result = resolvePointer(doc, current.$ref);
    if (!result.found) return null;
    current = result.node;
  }
  return current;
}

function validateOpenApi(doc, rel) {
  const issues = [];
  const add = (where, message) => issues.push(`${rel}: ${where}: ${message}`);
  let operations = 0;

  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return { issues: [`${rel}: root must be an object`], operations };
  if (typeof doc.openapi !== 'string' || !/^3\.1\.\d+$/.test(doc.openapi)) add('openapi', 'must be a 3.1.x version string');
  if (typeof doc.info?.title !== 'string' || !doc.info.title) add('info.title', 'is required');
  if (typeof doc.info?.version !== 'string' || !doc.info.version) add('info.version', 'is required');
  if (!doc.paths && !doc.webhooks && !doc.components) add('root', 'needs at least one of paths, webhooks or components');

  // Every $ref must resolve
  (function walk(node, path) {
    if (Array.isArray(node)) return node.forEach((item, i) => walk(item, `${path}/${i}`));
    if (!node || typeof node !== 'object') return;
    if (typeof node.$ref === 'string') {
      const result = resolvePointer(doc, node.$ref);
      if (result.external) add(path, `external $ref "${node.$ref}" is not checked`);
      else if (!result.found) add(path, `$ref "${node.$ref}" does not resolve`);
    }
    for (const [key, value] of Object.entries(node)) walk(value, `${path}/${key}`);
  })(doc, '#');

  // Schemas: `required` names must be declared in `properties`
  (function walkSchemas(node, path) {
    if (Array.isArray(node)) return node.forEach((item, i) => walkSchemas(item, `${path}/${i}`));
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node.required) && node.properties && typeof node.properties === 'object') {
      for (const name of node.required) {
        if (!(name in node.properties)) add(path, `required property "${name}" is not defined in properties`);
      }
    }
    for (const [key, value] of Object.entries(node)) walkSchemas(value, `${path}/${key}`);
  })(doc.components?.schemas ?? {}, '#/components/schemas');

  const schemes = new Set(Object.keys(doc.components?.securitySchemes ?? {}));
  const checkSecurity = (requirements, where) => {
    for (const requirement of requirements ?? []) {
      for (const name of Object.keys(requirement)) {
        if (!schemes.has(name)) add(where, `security scheme "${name}" is not defined in components.securitySchemes`);
      }
    }
  };
  checkSecurity(doc.security, 'security');

  const operationIds = new Map();
  const checkPathItems = (items, kind) => {
    for (const [name, rawItem] of Object.entries(items ?? {})) {
      const item = deref(doc, rawItem) ?? {};
      if (kind === 'paths' && !name.startsWith('/')) add(`paths["${name}"]`, 'path must start with "/"');
      const templated = kind === 'paths' ? [...name.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]) : [];
      const pathLevel = (item.parameters ?? []).map((p) => deref(doc, p)).filter(Boolean);

      for (const method of HTTP_METHODS) {
        const op = item[method];
        if (!op) continue;
        operations += 1;
        const where = `${kind}["${name}"].${method}`;

        if (op.operationId) {
          if (operationIds.has(op.operationId)) add(where, `duplicate operationId "${op.operationId}" (also ${operationIds.get(op.operationId)})`);
          else operationIds.set(op.operationId, where);
        }

        const responses = op.responses;
        if (!responses || typeof responses !== 'object' || Object.keys(responses).length === 0) {
          add(where, 'must define at least one response');
        } else {
          for (const [code, rawResponse] of Object.entries(responses)) {
            if (!/^([1-5]\d\d|[1-5]XX|default)$/.test(code)) add(where, `invalid response key "${code}"`);
            const response = deref(doc, rawResponse);
            if (response && typeof response.description !== 'string') add(`${where}.responses.${code}`, 'response needs a description');
          }
        }

        const params = [...pathLevel, ...(op.parameters ?? []).map((p) => deref(doc, p)).filter(Boolean)];
        const seen = new Set();
        for (const param of params) {
          if (!param.name || !['query', 'header', 'path', 'cookie'].includes(param.in)) {
            add(where, `parameter ${JSON.stringify(param.name)} needs a name and a valid "in"`);
            continue;
          }
          const id = `${param.in}:${param.in === 'header' ? param.name.toLowerCase() : param.name}`;
          if (seen.has(id)) continue; // the same parameter at path and operation level
          seen.add(id);
          if (!param.schema && !param.content) add(where, `parameter "${param.name}" needs a schema or content`);
          if (param.in === 'path') {
            if (param.required !== true) add(where, `path parameter "${param.name}" must be required`);
            if (!templated.includes(param.name)) add(where, `path parameter "${param.name}" is not in the path template`);
          }
        }
        for (const name of templated) {
          if (!params.some((p) => p.in === 'path' && p.name === name)) add(where, `path template variable {${name}} has no matching path parameter`);
        }

        checkSecurity(op.security, `${where}.security`);
      }
    }
  };
  checkPathItems(doc.paths, 'paths');
  checkPathItems(doc.webhooks, 'webhooks');

  return { issues, operations };
}

const openapiDir = join(root, 'openapi');
const openapiFiles = (await readdir(openapiDir).catch(() => [])).filter((name) => name.endsWith('.json'));
const openapiSummaries = [];
for (const name of openapiFiles) {
  const rel = `openapi/${name}`;
  let doc;
  try {
    doc = JSON.parse(await readFile(join(openapiDir, name), 'utf8'));
  } catch (error) {
    problems.push(`${rel}: invalid JSON: ${error.message}`);
    continue;
  }
  const { issues, operations } = validateOpenApi(doc, rel);
  problems.push(...issues);
  if (!issues.length) {
    openapiSummaries.push(`${rel}: OpenAPI ${doc.openapi} "${doc.info.title}" ${doc.info.version}, ${operations} operations (${Object.keys(doc.paths ?? {}).length} paths, ${Object.keys(doc.webhooks ?? {}).length} webhooks), ${Object.keys(doc.components?.schemas ?? {}).length} schemas`);
  }
}

console.log('Questions per chapter:');
for (const [rel, count] of questionCounts) console.log(`  ${String(count).padStart(3)}  ${rel}`);
const total = questionCounts.reduce((sum, [, count]) => sum + count, 0);
console.log(`  ${String(total).padStart(3)}  total\n`);

console.log(`Checked ${files.length} Markdown files, ${linkCount} relative links, ${detailsCount} <details> blocks, ${questionTitles.size} unique question titles.`);
console.log(`Ran ${runnable.length} runnable examples with Node ${process.version}: ${passed} passed.`);
for (const summary of openapiSummaries) console.log(`Valid ${summary}.`);
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  for (const problem of problems) console.log(`  - ${problem}`);
  process.exit(1);
}
console.log('All links resolve, every <details> is balanced, question titles are unique, every example prints what it claims and the OpenAPI document is valid.');
