#!/usr/bin/env node
'use strict';

/**
 * One-command local release gate runner for 《古文观止》.
 *
 * Flags:
 *   --compile   Run build_volume.py --compile and stamp_asset_versions.js before static gates
 *   --browser   Run headless Chrome CDP regression (verify_browser.js) after static gates
 *   --status    Print 12-volume corpus progress table at the end
 *
 * Usage:
 *   node scripts/guwen/run_gates.js
 *   node scripts/guwen/run_gates.js --compile --browser --status
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');

function resolvePythonBin() {
  for (const bin of ['python', 'python3']) {
    const probe = spawnSync(bin, ['--version'], { cwd: ROOT, stdio: 'ignore' });
    if (!probe.error && probe.status === 0) return bin;
  }
  return 'python';
}

function runCommandStep(label, cmd, args) {
  console.log(`\n=== [GATE] ${label} ===`);
  const start = Date.now();
  const res = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
  const elapsed = ((Date.now() - start) / 1000).toFixed(2);
  if (res.error) {
    throw new Error(`${label} failed to spawn (${cmd}): ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`${label} exited with code ${res.status} (${elapsed}s)`);
  }
  console.log(`PASS: ${label} (${elapsed}s)`);
}

function collectFilesRecursive(relDir, exts, out, skipDirNames) {
  const fullDir = path.join(ROOT, relDir);
  if (!fs.existsSync(fullDir)) return;
  const entries = fs.readdirSync(fullDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (skipDirNames.has(entry.name)) continue;
      collectFilesRecursive(path.join(relDir, entry.name), exts, out, skipDirNames);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!exts || exts.has(ext)) {
        out.push(path.join(relDir, entry.name).replace(/\\/g, '/'));
      }
    }
  }
}

function runSecurityAndHygieneGate() {
  console.log('\n=== [GATE] Security, strict CSP, zero-CDN, UTF-8 no-BOM & PII/local-path hygiene ===');
  const start = Date.now();

  // 1. Validate edgeone.json wildcard source & 6 strict security headers
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'edgeone.json'), 'utf8'));
  if (!Array.isArray(cfg.headers)) {
    throw new Error('edgeone.json missing headers array');
  }
  const rule = cfg.headers.find((h) => h.source === '/*');
  if (!rule || !Array.isArray(rule.headers)) {
    throw new Error('edgeone.json missing wildcard /* header rule');
  }
  if (cfg.headers.some((h) => h.source === '/(.*)')) {
    throw new Error('edgeone.json must use wildcard /* instead of regex /(.*)');
  }
  const requiredHeaders = [
    'Content-Security-Policy',
    'Strict-Transport-Security',
    'X-Content-Type-Options',
    'X-Frame-Options',
    'Referrer-Policy',
    'Permissions-Policy',
  ];
  const headerMap = new Map(rule.headers.map((h) => [h.key, h.value]));
  for (const key of requiredHeaders) {
    if (!headerMap.has(key)) {
      throw new Error(`Missing required security header: ${key}`);
    }
  }
  for (const h of rule.headers) {
    if (
      typeof h.value !== 'string' ||
      !h.value ||
      h.value.length > 1000 ||
      /[^\x20-\x7E]/.test(h.value)
    ) {
      throw new Error(`Header violates EdgeOne ASCII/length constraint: ${h.key}`);
    }
    if (/unsafe-inline/i.test(h.value)) {
      throw new Error(`Disallowed unsafe-inline directive in header: ${h.key}`);
    }
  }

  // 2. Assert index.html has zero inline <script> tags and zero external CDN/resource URLs
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptRe.exec(html)) !== null) {
    const attrs = match[1] || '';
    const body = (match[2] || '').trim();
    if (!/\bsrc\s*=/i.test(attrs) || body.length > 0) {
      throw new Error('Inline <script> detected in index.html');
    }
  }
  const externalPatterns = [
    /<script\b[^>]*\bsrc\s*=\s*['"]\s*(?:https?:)?\/\//i,
    /<link\b[^>]*\bhref\s*=\s*['"]\s*(?:https?:)?\/\//i,
    /<img\b[^>]*\bsrc\s*=\s*['"]\s*(?:https?:)?\/\//i,
    /url\(\s*['"]?\s*(?:https?:)?\/\//i,
    /(?:fonts\.googleapis\.com|fonts\.gstatic\.com|fonts\.loli\.net|gstatic\.loli\.net|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|unpkg\.com|esm\.sh)/i,
  ];
  for (const re of externalPatterns) {
    if (re.test(html)) {
      throw new Error(`External CDN or hotlinked asset URL detected in index.html: ${re}`);
    }
  }

  // 3. Collect repo text files across data/, js/, css/, docs/, scripts/, index.html, edgeone.json
  const textExts = new Set(['.json', '.js', '.css', '.html', '.md', '.py', '.svg', '.txt', '.yml', '.yaml']);
  const skipDirs = new Set(['node_modules', '.git', 'tmp', 'raw_texts', '__pycache__']);
  const filesToCheck = ['index.html', 'edgeone.json'];
  for (const dir of ['data', 'js', 'css', 'docs', 'scripts']) {
    collectFilesRecursive(dir, textExts, filesToCheck, skipDirs);
  }

  // Build PII/local-path leak detectors dynamically so this script does not contain literal matches
  const winUserSegment = 'Us' + 'ers';
  const workspaceToken = 'Agent' + 'Workspace';
  const mailDomains = ['gm' + 'ail', 'q' + 'q', '16' + '3', '12' + '6', 'out' + 'look', 'hot' + 'mail'].join('|');
  const leakRules = [
    {
      name: 'Windows user home path',
      re: new RegExp('[A-Za-z]:\\\\+' + winUserSegment + '\\\\+[^\\\\\\s"\'`]+', 'i'),
    },
    {
      name: 'POSIX user home path',
      re: new RegExp('(?:^|[\\s"\'(=])/' + winUserSegment + '/[^/\\s"\'`]+', 'm'),
    },
    {
      name: 'Personal workspace path',
      re: new RegExp(workspaceToken, 'i'),
    },
    {
      name: 'Personal email address',
      re: new RegExp('[A-Za-z0-9._%+-]+@(?:' + mailDomains + ')\\.com\\b', 'i'),
    },
  ];

  const violations = [];
  for (const rel of filesToCheck) {
    const full = path.join(ROOT, rel);
    const buf = fs.readFileSync(full);
    if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) {
      violations.push(`UTF-8 BOM detected in ${rel}`);
    }
    const content = buf.toString('utf8');
    for (const ruleItem of leakRules) {
      const m = content.match(ruleItem.re);
      if (m) {
        violations.push(`${ruleItem.name} leak in ${rel}: ${m[0].trim()}`);
      }
    }
  }

  if (violations.length > 0) {
    throw new Error(`Hygiene violations (${violations.length}):\n  - ${violations.join('\n  - ')}`);
  }

  const elapsed = ((Date.now() - start) / 1000).toFixed(2);
  console.log(
    `PASS: edgeone.json (${rule.headers.length} headers), index.html (0 inline scripts, 0 CDNs), ` +
      `and ${filesToCheck.length} UTF-8 no-BOM / zero-leak files verified (${elapsed}s)`
  );
}

function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    console.log('Usage: node scripts/guwen/run_gates.js [--compile] [--browser] [--status]');
    return;
  }

  const doCompile = args.has('--compile');
  const doBrowser = args.has('--browser');
  const doStatus = args.has('--status');
  const pythonBin = resolvePythonBin();
  const totalStart = Date.now();
  let stepsRun = 0;

  try {
    if (doCompile) {
      runCommandStep('Compile volumes -> works_sample.json & anthologies.json', pythonBin, [
        'scripts/guwen/build_volume.py',
        '--compile',
      ]);
      stepsRun++;
      runCommandStep('Stamp LF-normalized asset content hashes', process.execPath, [
        'scripts/guwen/stamp_asset_versions.js',
      ]);
      stepsRun++;
    }

    runCommandStep('1/6 Schema unit & query index tests', process.execPath, [
      'scripts/guwen/test_schema.js',
    ]);
    stepsRun++;

    runCommandStep('2/6 Graph layout & rendering unit tests', process.execPath, [
      'scripts/guwen/test_graph.js',
    ]);
    stepsRun++;

    runCommandStep('3/6 Corpus schema, relations & WebP asset validation', process.execPath, [
      'scripts/guwen/validate_corpus.js',
    ]);
    stepsRun++;

    runCommandStep('4/6 Corpus controlled vocabulary, catalog & philology proofread', process.execPath, [
      'scripts/guwen/proofread_corpus.js',
    ]);
    stepsRun++;

    runCommandStep('5/6 Asset manifest content-hash freshness check', process.execPath, [
      'scripts/guwen/stamp_asset_versions.js',
      '--check',
    ]);
    stepsRun++;

    runSecurityAndHygieneGate();
    stepsRun++;

    if (doBrowser) {
      runCommandStep('Headless Chrome CDP browser regression', process.execPath, [
        'scripts/guwen/verify_browser.js',
      ]);
      stepsRun++;
    }

    if (doStatus) {
      runCommandStep('Corpus 12-volume status report', pythonBin, [
        'scripts/guwen/build_volume.py',
        '--status',
      ]);
      stepsRun++;
    }

    const totalElapsed = ((Date.now() - totalStart) / 1000).toFixed(2);
    console.log(`\nSUMMARY: PASS (${stepsRun} steps completed in ${totalElapsed}s)`);
  } catch (err) {
    const totalElapsed = ((Date.now() - totalStart) / 1000).toFixed(2);
    console.error(`\nSUMMARY: FAIL after ${totalElapsed}s -> ${err.message}`);
    process.exitCode = 1;
  }
}

main();
