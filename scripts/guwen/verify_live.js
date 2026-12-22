#!/usr/bin/env node
'use strict';

/**
 * Zero-dependency Node 22+ post-push live deployment & GitHub Actions verifier.
 *
 * Compares local HEAD, local index.html asset_manifest stamp, and local works count
 * against the live site and GitHub Actions workflow runs.
 *
 * Usage:
 *   node scripts/guwen/verify_live.js
 *   node scripts/guwen/verify_live.js --once
 *   node scripts/guwen/verify_live.js --url https://guwenatlas.top/ --repo owner/repo --timeout 180 --interval 10
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseArgs(argv) {
  const opts = {
    url: 'https://guwenatlas.top/',
    repo: 'guinanren0206011-hue/guwen',
    timeout: 180,
    interval: 10,
    once: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--url' && argv[i + 1]) {
      opts.url = argv[++i];
    } else if (arg.startsWith('--url=')) {
      opts.url = arg.slice('--url='.length);
    } else if (arg === '--repo' && argv[i + 1]) {
      opts.repo = argv[++i];
    } else if (arg.startsWith('--repo=')) {
      opts.repo = arg.slice('--repo='.length);
    } else if (arg === '--timeout' && argv[i + 1]) {
      opts.timeout = Number(argv[++i]);
    } else if (arg.startsWith('--timeout=')) {
      opts.timeout = Number(arg.slice('--timeout='.length));
    } else if (arg === '--interval' && argv[i + 1]) {
      opts.interval = Number(argv[++i]);
    } else if (arg.startsWith('--interval=')) {
      opts.interval = Number(arg.slice('--interval='.length));
    } else if (arg === '--once') {
      opts.once = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/guwen/verify_live.js [--url <url>] [--repo <owner/repo>] [--timeout <sec>] [--interval <sec>] [--once]'
      );
      process.exit(0);
    }
  }
  if (!opts.url.endsWith('/')) opts.url += '/';
  if (!Number.isFinite(opts.timeout) || opts.timeout <= 0) opts.timeout = 180;
  if (!Number.isFinite(opts.interval) || opts.interval <= 0) opts.interval = 10;
  return opts;
}

function readLocalExpectations() {
  const localHead = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: ROOT,
    encoding: 'utf8',
  }).trim();

  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const manifestMatch = indexHtml.match(/asset_manifest\.js\?v=([a-f0-9]+)/i);
  if (!manifestMatch) {
    throw new Error('Could not find asset_manifest.js?v=<hash> in local index.html');
  }
  const expectedManifestStamp = `asset_manifest.js?v=${manifestMatch[1]}`;

  const works = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/works_sample.json'), 'utf8'));
  if (!Array.isArray(works)) {
    throw new Error('Local data/works_sample.json is not a JSON array');
  }
  const localWorksCount = works.length;

  const manifestJs = fs.readFileSync(path.join(ROOT, 'js/guwen/asset_manifest.js'), 'utf8');
  const worksHashMatch = manifestJs.match(/"data\/works_sample\.json"\s*:\s*"([a-f0-9]+)"/i);
  if (!worksHashMatch) {
    throw new Error('Could not find data/works_sample.json hash in local js/guwen/asset_manifest.js');
  }
  const expectedWorksHash = worksHashMatch[1];

  return {
    localHead,
    expectedManifestStamp,
    localWorksCount,
    expectedWorksHash,
  };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, Object.assign({}, options, { signal: controller.signal }));
  } finally {
    clearTimeout(timer);
  }
}

async function checkOnce(opts, expected) {
  const reasons = [];
  const summary = {
    passed: false,
    checkedAt: new Date().toISOString(),
    url: opts.url,
    repo: opts.repo,
    localHead: expected.localHead,
    expectedManifestStamp: expected.expectedManifestStamp,
    liveManifestStamp: null,
    localWorksCount: expected.localWorksCount,
    liveWorksCount: null,
    httpStatus: null,
    hasCsp: false,
    hasHsts: false,
    ETag: null,
    'Last-Modified': null,
    ciRunUrl: null,
    ciStatus: null,
    ciConclusion: null,
    liveMatched: false,
    ciMatched: false,
    reasons,
  };

  // 1. Poll live HTML
  let htmlOk = false;
  try {
    const htmlUrl = `${opts.url}?t=${Date.now()}`;
    const res = await fetchWithTimeout(htmlUrl, {
      headers: {
        'Cache-Control': 'no-cache',
        'User-Agent': 'guwen-verify-live/1.0',
      },
    });
    summary.httpStatus = res.status;
    summary.ETag = res.headers.get('etag');
    summary['Last-Modified'] = res.headers.get('last-modified');
    summary.hasCsp = Boolean(res.headers.get('content-security-policy'));
    summary.hasHsts = Boolean(res.headers.get('strict-transport-security'));

    const html = await res.text();
    const liveStampMatch = html.match(/asset_manifest\.js\?v=([a-f0-9]+)/i);
    summary.liveManifestStamp = liveStampMatch ? `asset_manifest.js?v=${liveStampMatch[1]}` : null;

    if (res.status !== 200) {
      reasons.push(`Live HTML returned HTTP ${res.status}`);
    }
    if (!summary.hasCsp) {
      reasons.push('Missing Content-Security-Policy header on live HTML');
    }
    if (!summary.hasHsts) {
      reasons.push('Missing Strict-Transport-Security header on live HTML');
    }
    if (!html.includes(expected.expectedManifestStamp)) {
      reasons.push(
        `Live HTML manifest stamp mismatch: expected ${expected.expectedManifestStamp}, got ${summary.liveManifestStamp || 'none'}`
      );
    }
    htmlOk =
      res.status === 200 &&
      summary.hasCsp &&
      summary.hasHsts &&
      html.includes(expected.expectedManifestStamp);
  } catch (err) {
    reasons.push(`Live HTML request failed: ${err && err.message ? err.message : String(err)}`);
  }

  // 2. Poll live data/works_sample.json?v=<worksHash>
  let worksOk = false;
  try {
    const worksUrl = `${opts.url}data/works_sample.json?v=${expected.expectedWorksHash}`;
    const res = await fetchWithTimeout(worksUrl, {
      headers: {
        'Cache-Control': 'no-cache',
        'User-Agent': 'guwen-verify-live/1.0',
      },
    });
    if (res.status !== 200) {
      reasons.push(`Live works_sample.json returned HTTP ${res.status}`);
    } else {
      const payload = await res.json();
      if (Array.isArray(payload)) {
        summary.liveWorksCount = payload.length;
        if (payload.length !== expected.localWorksCount) {
          reasons.push(
            `Live works count mismatch: expected ${expected.localWorksCount}, got ${payload.length}`
          );
        } else {
          worksOk = true;
        }
      } else {
        reasons.push('Live works_sample.json did not return a JSON array');
      }
    }
  } catch (err) {
    reasons.push(`Live works_sample.json request failed: ${err && err.message ? err.message : String(err)}`);
  }

  summary.liveMatched = htmlOk && worksOk;

  // 3. Query GitHub Actions API for a run matching localHead
  try {
    const apiUrl = `https://api.github.com/repos/${opts.repo}/actions/runs?per_page=5`;
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'guwen-verify-live/1.0',
    };
    if (process.env.GITHUB_TOKEN) {
      headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    }
    const res = await fetchWithTimeout(apiUrl, { headers });
    if (res.status !== 200) {
      reasons.push(`GitHub Actions API returned HTTP ${res.status}`);
    } else {
      const data = await res.json();
      const runs = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
      const matchingRun = runs.find((r) => r && r.head_sha === expected.localHead);
      if (!matchingRun) {
        const latestSha = runs[0] && runs[0].head_sha ? runs[0].head_sha.slice(0, 7) : 'none';
        reasons.push(
          `No GitHub Actions run found for local HEAD ${expected.localHead.slice(0, 7)} (latest CI SHA: ${latestSha})`
        );
      } else {
        summary.ciRunUrl = matchingRun.html_url || null;
        summary.ciStatus = matchingRun.status || null;
        summary.ciConclusion = matchingRun.conclusion || null;
        if (matchingRun.status === 'completed' && matchingRun.conclusion === 'success') {
          summary.ciMatched = true;
        } else {
          reasons.push(
            `GitHub Actions run for HEAD not yet green (status=${matchingRun.status}, conclusion=${matchingRun.conclusion})`
          );
        }
      }
    }
  } catch (err) {
    reasons.push(`GitHub Actions API query failed: ${err && err.message ? err.message : String(err)}`);
  }

  summary.passed = summary.liveMatched && summary.ciMatched;
  return summary;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const expected = readLocalExpectations();
  const deadline = Date.now() + opts.timeout * 1000;

  let lastResult = null;
  let attempt = 0;

  while (true) {
    attempt += 1;
    lastResult = await checkOnce(opts, expected);
    if (lastResult.passed || opts.once) {
      break;
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      break;
    }
    const waitMs = Math.min(opts.interval * 1000, remainingMs);
    console.error(
      `[attempt ${attempt}] waiting ${Math.ceil(waitMs / 1000)}s: ${lastResult.reasons.join('; ')}`
    );
    await sleep(waitMs);
  }

  console.log(JSON.stringify(lastResult, null, 2));
  if (!lastResult.passed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(
    JSON.stringify({ passed: false, error: err && err.message ? err.message : String(err) }, null, 2)
  );
  process.exitCode = 1;
});
