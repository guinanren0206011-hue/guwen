#!/usr/bin/env node
'use strict';

/**
 * Data-driven headless Chrome CDP verification harness for 《古文观止》.
 *
 * Dynamically reads edgeone.json and data/*.json (zero hardcoded work/edition/volume counts),
 * serves the repo root on 127.0.0.1:0 with exact EdgeOne security headers (adapted for HTTP),
 * launches Chrome with an ephemeral CDP port and temporary user-data-dir, and verifies:
 *   - 0 console errors, 0 runtime exceptions, 0 HTTP >= 400 responses, 0 CSP violations
 *   - Header shows exact works.length and relations.length
 *   - Every complete volume in anthologies.json shows exact count in volume filter dropdown
 *   - Atlas view edition tab count === editions.length + 1
 *   - Last curated edition node count, edge count >= 1, and hover-sweep non-hijack of evidence bar
 *   - Focused single-work star graph hairball cap (1..11 nodes when works.length > 12)
 *   - Filter <select> text fit (selected + longest option <= innerW), edition-tabs vertical non-clipping,
 *     and visible button/pill horizontal non-overflow in both Read and Atlas views at 1440x900 & 1280x800
 *   - Zero horizontal overflow at 1440x900, 1280x800, and 390x844
 *
 * Usage:
 *   node scripts/guwen/verify_browser.js
 *   node scripts/guwen/verify_browser.js --screenshot tmp/custom.png --edition "北宋士风与政论"
 */

const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseArgs(argv) {
  const opts = {
    screenshot: 'tmp/verify_browser_latest.png',
    edition: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--screenshot' && argv[i + 1]) {
      opts.screenshot = argv[++i];
    } else if (arg.startsWith('--screenshot=')) {
      opts.screenshot = arg.slice('--screenshot='.length);
    } else if (arg === '--edition' && argv[i + 1]) {
      opts.edition = argv[++i];
    } else if (arg.startsWith('--edition=')) {
      opts.edition = arg.slice('--edition='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/guwen/verify_browser.js [--screenshot <path>] [--edition <title>]');
      process.exit(0);
    }
  }
  return opts;
}

function readJson(relPath) {
  const full = path.join(ROOT, relPath);
  const raw = fs.readFileSync(full, 'utf8');
  if (raw.charCodeAt(0) === 0xFEFF) {
    throw new Error(`UTF-8 BOM detected in ${relPath}`);
  }
  return JSON.parse(raw);
}

function resolveChromeBinary() {
  const candidates = [];
  if (process.env.CHROME_PATH && process.env.CHROME_PATH.trim()) {
    candidates.push(process.env.CHROME_PATH.trim());
  }
  candidates.push(
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  );
  for (const bin of candidates) {
    if (fs.existsSync(bin)) {
      return bin;
    }
  }
  throw new Error(
    'Chrome binary not found. Set CHROME_PATH or install Google Chrome in a standard location.'
  );
}

function buildLocalSecurityHeaders(edgeone) {
  const rule =
    (Array.isArray(edgeone.headers) && edgeone.headers.find((h) => h.source === '/*')) ||
    (Array.isArray(edgeone.headers) && edgeone.headers[0]);
  if (!rule || !Array.isArray(rule.headers)) {
    throw new Error('edgeone.json missing valid headers rule');
  }
  const secHeaders = {};
  for (const h of rule.headers) {
    if (h.key === 'Strict-Transport-Security') continue;
    let val = h.value;
    if (h.key === 'Content-Security-Policy') {
      val = val
        .replace(/;\s*upgrade-insecure-requests\b/gi, '')
        .replace(/\bupgrade-insecure-requests\s*;?\s*/gi, '')
        .trim();
    }
    secHeaders[h.key] = val;
  }
  return secHeaders;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function startStaticServer(secHeaders) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let cleanPath = '/';
      try {
        cleanPath = decodeURIComponent((req.url || '/').split('?')[0]);
      } catch (_err) {
        res.writeHead(400);
        res.end('Bad Request');
        return;
      }
      let rel = cleanPath.replace(/^\/+/, '');
      if (rel === '' || rel.endsWith('/')) rel += 'index.html';
      const full = path.resolve(ROOT, rel);
      const relFromRoot = path.relative(ROOT, full);
      if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      fs.readFile(full, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        const ext = path.extname(full).toLowerCase();
        res.writeHead(
          200,
          Object.assign({ 'Content-Type': MIME[ext] || 'application/octet-stream' }, secHeaders)
        );
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(err);
          }
        });
      })
      .on('error', reject);
  });
}

async function cleanupDirWithRetries(dirPath) {
  for (let i = 0; i < 6; i++) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch (_err) {
      await sleep(150);
    }
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const chromeBin = resolveChromeBinary();

  const edgeone = readJson('edgeone.json');
  const works = readJson('data/works_sample.json');
  const editions = readJson('data/editions.json');
  const relations = readJson('data/relations_sample.json');
  const anthologies = readJson('data/anthologies.json');
  const catalog = readJson('data/guwenguanzhi_catalog.json');

  if (!Array.isArray(works) || works.length === 0) {
    throw new Error('data/works_sample.json is empty or invalid');
  }
  if (!Array.isArray(editions) || editions.length === 0) {
    throw new Error('data/editions.json is empty or invalid');
  }
  if (!Array.isArray(relations)) {
    throw new Error('data/relations_sample.json is invalid');
  }

  const worksById = new Set(works.map((w) => w.id));
  const catalogVolById = new Map(
    (Array.isArray(catalog.volumes) ? catalog.volumes : []).map((v) => [v.volumeId, v])
  );
  const primaryAnth = Array.isArray(anthologies) && anthologies.length > 0 ? anthologies[0] : null;
  const workVolumeById = new Map();
  const completeVolumes = [];
  if (primaryAnth && Array.isArray(primaryAnth.volumes)) {
    for (const vol of primaryAnth.volumes) {
      const volWorkIds = Array.isArray(vol.workIds) ? vol.workIds : [];
      for (const wid of volWorkIds) {
        workVolumeById.set(wid, vol.id);
      }
      const authoredCount = volWorkIds.filter((id) =>
        worksById.has(id)
      ).length;
      const catVol = catalogVolById.get(vol.id);
      if (catVol && authoredCount === catVol.workCount) {
        completeVolumes.push({
          volumeId: vol.id,
          title: vol.title,
          expectedCount: authoredCount,
        });
      }
    }
  }

  const lastEdition = editions[editions.length - 1];
  const lastEditionFirstWorkId =
    Array.isArray(lastEdition.orderedWorkIds) && lastEdition.orderedWorkIds.length > 0
      ? lastEdition.orderedWorkIds[0]
      : null;
  const lastEditionFirstVolumeId = lastEditionFirstWorkId
    ? workVolumeById.get(lastEditionFirstWorkId) || null
    : null;
  const snapshotTargetTitle = opts.edition ? opts.edition : lastEdition.title;
  const screenshotPath = path.isAbsolute(opts.screenshot)
    ? opts.screenshot
    : path.resolve(ROOT, opts.screenshot);
  fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });

  const secHeaders = buildLocalSecurityHeaders(edgeone);
  const { server, port } = await startStaticServer(secHeaders);
  const cdpPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guwen-cdp-'));

  const chrome = spawn(
    chromeBin,
    [
      '--headless=new',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--window-size=1440,900',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  const report = {
    passed: false,
    expected: {
      worksCount: works.length,
      relationsCount: relations.length,
      editionsCount: editions.length,
      expectedEditionTabs: editions.length + 1,
      lastEditionTitle: lastEdition.title,
      lastEditionExpectedNodes: lastEdition.orderedWorkIds.length,
      completeVolumesCount: completeVolumes.length,
    },
    consoleErrors: [],
    consoleWarnings: [],
    preloadWarnings: [],
    exceptions: [],
    failedRequests: [],
    cspLogs: [],
    cspEvents: [],
    checks: {},
    failures: [],
    screenshot: path.relative(ROOT, screenshotPath).replace(/\\/g, '/'),
  };

  let ws = null;
  try {
    let target = null;
    for (let i = 0; i < 60; i++) {
      try {
        const list = await httpGetJson(`http://127.0.0.1:${cdpPort}/json/list`);
        target = list.find((item) => item.type === 'page' && item.webSocketDebuggerUrl);
        if (target) break;
      } catch (_err) {
        // Chrome CDP not ready yet
      }
      await sleep(200);
    }
    if (!target) {
      throw new Error(`Chrome CDP target did not become ready on port ${cdpPort}`);
    }

    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    let msgId = 0;
    const pending = new Map();
    const requestedPaths = [];
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id && pending.has(m.id)) {
        pending.get(m.id)(m);
        pending.delete(m.id);
      } else if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params && m.params.exceptionDetails;
        report.exceptions.push((d && d.text) || 'Runtime exception');
      } else if (m.method === 'Runtime.consoleAPICalled' && m.params && m.params.type === 'error') {
        const txt = (m.params.args || []).map((a) => a.value || a.description || '').join(' ');
        report.consoleErrors.push(txt);
      } else if (m.method === 'Runtime.consoleAPICalled' && m.params && m.params.type === 'warning') {
        const txt = (m.params.args || []).map((a) => a.value || a.description || '').join(' ');
        report.consoleWarnings.push(txt);
        if (/preload/i.test(txt)) {
          report.preloadWarnings.push(txt);
        }
      } else if (m.method === 'Log.entryAdded') {
        const entry = (m.params && m.params.entry) || {};
        const txt = entry.text || '';
        if (/Content Security Policy|Refused to/i.test(txt)) {
          report.cspLogs.push(txt);
        } else if (entry.level === 'warning') {
          if (/Permissions-Policy header:\s*Unrecognized feature:\s*'interest-cohort'/i.test(txt)) {
            return;
          }
          report.consoleWarnings.push(txt);
          if (/preload/i.test(txt)) {
            report.preloadWarnings.push(txt);
          }
        }
      } else if (
        m.method === 'Network.requestWillBeSent' &&
        m.params &&
        m.params.request &&
        m.params.request.url
      ) {
        try {
          const parsedUrl = new URL(m.params.request.url);
          requestedPaths.push(parsedUrl.pathname);
        } catch (_err) {
          requestedPaths.push(String(m.params.request.url));
        }
      } else if (
        m.method === 'Network.responseReceived' &&
        m.params &&
        m.params.response &&
        m.params.response.status >= 400
      ) {
        report.failedRequests.push(`${m.params.response.status} ${m.params.response.url}`);
      }
    });

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++msgId;
        pending.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
        ws.send(JSON.stringify({ id, method, params }));
      });

    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails) {
        throw new Error(`Eval error: ${JSON.stringify(r.exceptionDetails)}`);
      }
      return r.result ? r.result.value : undefined;
    };

    const waitForCondition = async (expr, timeoutMs = 8000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const ok = await evalJs(expr);
        if (ok) return true;
        await sleep(120);
      }
      return false;
    };

    const runUiFitAudit = async (viewName, viewportLabel) => {
      const audit = await evalJs(`(() => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const isVisible = (el) => {
          if (!el) return false;
          const cs = window.getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) {
            return false;
          }
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };

        const selects = [];
        const selectFailures = [];
        for (const sel of Array.from(document.querySelectorAll('select'))) {
          if (!isVisible(sel)) continue;
          const rect = sel.getBoundingClientRect();
          const cs = window.getComputedStyle(sel);
          const padL = parseFloat(cs.paddingLeft) || 0;
          const padR = parseFloat(cs.paddingRight) || 0;
          const borderL = parseFloat(cs.borderLeftWidth) || 0;
          const borderR = parseFloat(cs.borderRightWidth) || 0;
          const innerW = Math.max(0, rect.width - padL - padR - borderL - borderR);
          ctx.font = [
            cs.fontStyle || 'normal',
            cs.fontWeight || '400',
            cs.fontSize || '12px',
            cs.fontFamily || 'sans-serif',
          ].join(' ');

          const selectedOpt = sel.options[sel.selectedIndex];
          const selectedText = selectedOpt ? (selectedOpt.textContent || '').trim() : '';
          const selectedTextWidth = Number(ctx.measureText(selectedText).width.toFixed(2));

          let longestOptionText = '';
          let longestOptionWidth = 0;
          for (const opt of Array.from(sel.options)) {
            const txt = (opt.textContent || '').trim();
            const w = ctx.measureText(txt).width;
            if (w > longestOptionWidth) {
              longestOptionWidth = w;
              longestOptionText = txt;
            }
          }
          longestOptionWidth = Number(longestOptionWidth.toFixed(2));
          const roundedInnerW = Number(innerW.toFixed(2));
          const filterName = sel.getAttribute('data-filter') || sel.getAttribute('aria-label') || 'select';
          const selectedFits = selectedTextWidth <= innerW;
          const longestFits = longestOptionWidth <= innerW;

          const entry = {
            filter: filterName,
            boxW: Number(rect.width.toFixed(2)),
            innerW: roundedInnerW,
            selectedText,
            selectedTextWidth,
            selectedFits,
            longestOptionText,
            longestOptionWidth,
            longestFits,
          };
          selects.push(entry);
          if (!selectedFits) {
            selectFailures.push(
              \`select[\${filterName}] selected "\${selectedText}" (\${selectedTextWidth}px) > innerW (\${roundedInnerW}px)\`
            );
          }
          if (!longestFits) {
            selectFailures.push(
              \`select[\${filterName}] longest option "\${longestOptionText}" (\${longestOptionWidth}px) > innerW (\${roundedInnerW}px)\`
            );
          }
        }

        let editionTabs = null;
        const tabsEl = document.querySelector('.edition-tabs');
        if (tabsEl && isVisible(tabsEl)) {
          editionTabs = {
            scrollHeight: tabsEl.scrollHeight,
            clientHeight: tabsEl.clientHeight,
            clipped: tabsEl.scrollHeight > tabsEl.clientHeight + 1,
          };
        }

        const clippedControls = [];
        const controlSelector =
          'button, .micro-badge, .tax-pill, .volume-seal, .curriculum-tag, .mode-pill-static, .rel-badge';
        for (const el of Array.from(document.querySelectorAll(controlSelector))) {
          if (!isVisible(el)) continue;
          if (el.scrollWidth > el.clientWidth + 2) {
            clippedControls.push({
              tag: el.tagName.toLowerCase(),
              className: typeof el.className === 'string' ? el.className : '',
              text: (el.textContent || '').trim().slice(0, 40),
              scrollWidth: el.scrollWidth,
              clientWidth: el.clientWidth,
            });
          }
        }

        return {
          selectsCount: selects.length,
          selects,
          selectFailures,
          editionTabs,
          clippedControlsCount: clippedControls.length,
          clippedControls,
        };
      })()`);

      const key = `${viewName}_${viewportLabel}`;
      report.checks.uiFit = report.checks.uiFit || {};
      report.checks.uiFit[key] = {
        selectsCount: audit.selectsCount,
        allSelectsFit: audit.selectFailures.length === 0,
        editionTabs: audit.editionTabs,
        clippedControlsCount: audit.clippedControlsCount,
      };
      if (audit.selectsCount === 0) {
        report.failures.push(`[${key}] Expected visible <select> controls, found 0`);
      }
      for (const msg of audit.selectFailures) {
        report.failures.push(`[${key}] ${msg}`);
      }
      if (viewName === 'atlas') {
        if (!audit.editionTabs) {
          report.failures.push(`[${key}] Missing visible .edition-tabs container`);
        } else if (audit.editionTabs.clipped) {
          report.failures.push(
            `[${key}] .edition-tabs vertical clipping: scrollHeight=${audit.editionTabs.scrollHeight} > clientHeight=${audit.editionTabs.clientHeight}`
          );
        }
      }
      for (const ctrl of audit.clippedControls) {
        report.failures.push(
          `[${key}] Control overflow (${ctrl.tag}.${ctrl.className} "${ctrl.text}"): scrollWidth=${ctrl.scrollWidth} > clientWidth=${ctrl.clientWidth}`
        );
      }
      return audit;
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Log.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__guwenCspEvents = []; document.addEventListener('securitypolicyviolation', (e) => { window.__guwenCspEvents.push(e.violatedDirective || e.effectiveDirective || 'csp'); });`,
    });
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    const booted = await waitForCondition(
      `Boolean(document.querySelector('select[data-filter="volumeId"]') && document.querySelector('[data-view="atlas"]'))`,
      10000
    );
    if (!booted) {
      throw new Error('Application failed to boot within timeout');
    }
    await sleep(300);

    // 0. Fast-boot check: data/boot_bundle.json loaded once, 2MB works_sample.json NOT loaded on boot
    const initialDataPaths = requestedPaths.filter((p) => p.includes('/data/'));
    const bootBundleRequests = initialDataPaths.filter((p) => p.endsWith('/data/boot_bundle.json')).length;
    const worksMonolithOnBoot = initialDataPaths.some((p) => p.endsWith('/data/works_sample.json'));
    const initialReadProse = await evalJs(`({
      proseParas: document.querySelectorAll('.prose-para-block').length,
      loadingPlaceholders: document.querySelectorAll('.prose-loading').length
    })`);
    report.checks.fastBoot = {
      initialDataPaths,
      bootBundleLoaded: bootBundleRequests >= 1,
      bootBundleRequests,
      monolithAvoidedOnBoot: !worksMonolithOnBoot,
      initialProseParas: initialReadProse.proseParas,
      initialLoadingPlaceholders: initialReadProse.loadingPlaceholders,
    };
    if (bootBundleRequests < 1) {
      report.failures.push('Fast-boot check failed: data/boot_bundle.json was not fetched on boot');
    }
    if (bootBundleRequests > 1) {
      report.failures.push(
        `Fast-boot preload check failed: data/boot_bundle.json fetched ${bootBundleRequests} times (preload not consumed)`
      );
    }
    if (worksMonolithOnBoot) {
      report.failures.push(
        'Fast-boot check failed: monolithic data/works_sample.json should not be fetched on initial boot'
      );
    }
    if (initialReadProse.proseParas === 0 || initialReadProse.loadingPlaceholders > 0) {
      report.failures.push(
        `Fast-boot prose check failed: expected hydrated default work prose on boot (paras=${initialReadProse.proseParas}, loading=${initialReadProse.loadingPlaceholders})`
      );
    }

    // 1. Header counts, complete volume options, and read-view 1440x900 overflow check
    const readCheck = await evalJs(`(() => {
      const headerText = (document.querySelector('header') || {}).textContent || '';
      const sel = document.querySelector('select[data-filter="volumeId"]');
      const volumeOptions = {};
      if (sel) {
        for (const opt of Array.from(sel.options)) {
          if (opt.value) volumeOptions[opt.value] = (opt.textContent || '').trim();
        }
      }
      return {
        headerHasWorks: headerText.includes(${JSON.stringify(String(works.length))}),
        headerHasRelations: headerText.includes(${JSON.stringify(String(relations.length))}),
        volumeOptions,
        overflow1440Read: document.documentElement.scrollWidth > window.innerWidth,
      };
    })()`);

    const completeVolumeResults = {};
    for (const cv of completeVolumes) {
      const optText = readCheck.volumeOptions[cv.volumeId] || '';
      const matched = optText.includes(`(${cv.expectedCount})`);
      completeVolumeResults[cv.volumeId] = {
        optionText: optText,
        expectedCount: cv.expectedCount,
        matched,
      };
      if (!matched) {
        report.failures.push(
          `Complete volume ${cv.volumeId} expected "(${cv.expectedCount})" in option, got "${optText}"`
        );
      }
    }

    report.checks.header = {
      hasWorksCount: readCheck.headerHasWorks,
      hasRelationsCount: readCheck.headerHasRelations,
    };
    report.checks.completeVolumes = completeVolumeResults;
    report.checks.overflow1440Read = readCheck.overflow1440Read;

    if (!readCheck.headerHasWorks) {
      report.failures.push(`Header does not include works count ${works.length}`);
    }
    if (!readCheck.headerHasRelations) {
      report.failures.push(`Header does not include relations count ${relations.length}`);
    }
    if (readCheck.overflow1440Read) {
      report.failures.push('Horizontal overflow detected in read view at 1440x900');
    }

    await runUiFitAudit('read', '1440x900');

    // 1a. Switch to 章法评点 studio tab on default work (w_yueyanglouji) and verify critique UI & paragraph jump
    const critiqueCheck = await evalJs(`(() => {
      const tabBtn = document.querySelector('[data-action="set-studio-tab"][data-tab="skeleton"]');
      const tabLabel = tabBtn ? (tabBtn.textContent || '').trim() : '';
      if (tabBtn) tabBtn.click();
      return { tabFound: Boolean(tabBtn), tabLabel };
    })()`);
    await sleep(180);

    const critiqueDom = await evalJs(`(() => {
      const thesisEl = document.querySelector('.critique-thesis-box');
      const wuEl = document.querySelector('.critique-wu-box');
      const moveBtns = Array.from(document.querySelectorAll('.critique-move-btn'));
      const thesisText = thesisEl ? (thesisEl.textContent || '').trim() : '';
      const wuText = wuEl ? (wuEl.textContent || '').trim() : '';
      let clickedMove = false;
      let targetStart = null;
      let targetEnd = null;
      let highlightedIndices = [];
      let allRangeHighlighted = false;

      if (moveBtns.length > 0) {
        const btn = moveBtns[0];
        targetStart = Number(btn.getAttribute('data-para-start'));
        targetEnd = Number(btn.getAttribute('data-para-end'));
        btn.click();
        clickedMove = true;
        const hlNodes = Array.from(document.querySelectorAll('.prose-para-block.is-move-highlighted'));
        highlightedIndices = hlNodes.map((n) => Number(n.getAttribute('data-para-index')));
        if (Number.isInteger(targetStart) && Number.isInteger(targetEnd)) {
          allRangeHighlighted = true;
          for (let i = targetStart; i <= targetEnd; i += 1) {
            if (!highlightedIndices.includes(i)) {
              allRangeHighlighted = false;
              break;
            }
          }
        }
      }

      return {
        hasThesisBox: Boolean(thesisEl),
        thesisNonEmpty: thesisText.length > 0,
        movesCount: moveBtns.length,
        hasWuBox: Boolean(wuEl),
        wuNonEmpty: wuText.length > 0,
        clickedMove,
        targetStart,
        targetEnd,
        highlightedIndices,
        allRangeHighlighted,
        overflow1440ReadCritique: document.documentElement.scrollWidth > window.innerWidth,
      };
    })()`);

    report.checks.critiquePanel = Object.assign({}, critiqueCheck, critiqueDom);
    if (!critiqueCheck.tabFound || critiqueCheck.tabLabel !== '章法评点') {
      report.failures.push(
        `Read View studio tab expected label "章法评点", got "${critiqueCheck.tabLabel}" (found=${critiqueCheck.tabFound})`
      );
    }
    if (!critiqueDom.hasThesisBox || !critiqueDom.thesisNonEmpty) {
      report.failures.push('Critique check failed: .critique-thesis-box missing or empty on default work');
    }
    if (critiqueDom.movesCount < 3) {
      report.failures.push(`Critique check failed: expected >= 3 .critique-move-btn items, got ${critiqueDom.movesCount}`);
    }
    if (!critiqueDom.hasWuBox || !critiqueDom.wuNonEmpty) {
      report.failures.push('Critique check failed: .critique-wu-box missing or empty on default work');
    }
    if (!critiqueDom.clickedMove || !critiqueDom.allRangeHighlighted) {
      report.failures.push(
        `Critique move jump failed: range=[${critiqueDom.targetStart},${critiqueDom.targetEnd}], highlighted=[${critiqueDom.highlightedIndices.join(',')}]`
      );
    }
    if (critiqueDom.overflow1440ReadCritique) {
      report.failures.push('Horizontal overflow detected in read view (章法评点 tab) at 1440x900');
    }

    await runUiFitAudit('read_critique', '1440x900');

    // 1b. Read view 1280x800 overflow + UI-fit audit (with 章法评点 tab open)
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(200);
    const overflow1280Read = await evalJs(
      `document.documentElement.scrollWidth > window.innerWidth`
    );
    report.checks.overflow1280Read = overflow1280Read;
    if (overflow1280Read) {
      report.failures.push('Horizontal overflow detected in read view at 1280x800');
    }
    await runUiFitAudit('read', '1280x800');

    // 1c. Read view 390x844 overflow check (with 章法评点 tab open)
    await send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await sleep(220);
    const overflow390Read = await evalJs(
      `document.documentElement.scrollWidth > window.innerWidth`
    );
    report.checks.overflow390Read = overflow390Read;
    if (overflow390Read) {
      report.failures.push('Horizontal overflow detected in read view (章法评点 tab) at 390x844');
    }

    // Restore 1440x900 before Atlas checks & screenshot
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(200);

    // 2. Switch to Atlas view
    await evalJs(`document.querySelector('[data-view="atlas"]').click();`);
    await waitForCondition(`document.querySelectorAll('.edition-tabs button').length > 0`, 5000);
    await sleep(300);

    const editionTabsCount = await evalJs(
      `document.querySelectorAll('.edition-tabs button').length`
    );
    report.checks.editionTabsCount = editionTabsCount;
    if (editionTabsCount !== editions.length + 1) {
      report.failures.push(
        `Expected ${editions.length + 1} edition tabs, got ${editionTabsCount}`
      );
    }

    // 3. Click LAST curated edition and verify nodes, edges, and hover non-hijack
    const clickLastRes = await evalJs(`(() => {
      const targetId = ${JSON.stringify(lastEdition.id)};
      const targetTitle = ${JSON.stringify(lastEdition.title)};
      const tabs = Array.from(document.querySelectorAll('.edition-tabs button'));
      const btn =
        tabs.find((b) => b.getAttribute('data-edition-id') === targetId) ||
        tabs.find((b) => (b.textContent || '').trim() === targetTitle);
      if (btn) btn.click();
      return { clicked: Boolean(btn) };
    })()`);
    await waitForCondition(
      `document.querySelectorAll('.atlas-reading-sheet .prose-para-block').length > 0 && document.querySelectorAll('.atlas-reading-sheet .prose-loading').length === 0`,
      4000
    );
    await sleep(250);

    const lastEditionState = await evalJs(`(() => {
      const nodes = document.querySelectorAll('svg [data-node-id]').length;
      const edgeHits = Array.from(document.querySelectorAll('svg .graph-edge-hit'));
      const evBar = document.querySelector('[data-role="atlas-evidence-bar"]');
      const evBefore = evBar ? (evBar.textContent || '').trim() : '';
      for (const el of edgeHits) {
        el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      }
      const evAfter = evBar ? (evBar.textContent || '').trim() : '';
      const sheetProseParas = document.querySelectorAll('.atlas-reading-sheet .prose-para-block').length;
      const sheetLoadingCount = document.querySelectorAll('.atlas-reading-sheet .prose-loading').length;
      return {
        nodes,
        edges: edgeHits.length,
        evidenceNonEmpty: evBefore.length > 0,
        hoverNoHijack: evBefore.length > 0 && evBefore === evAfter,
        sheetProseParas,
        sheetLoadingCount,
        overflow1440Atlas: document.documentElement.scrollWidth > window.innerWidth,
      };
    })()`);

    const expectedVolPath = lastEditionFirstVolumeId
      ? `/data/volumes/${lastEditionFirstVolumeId}.json`
      : null;
    const expectedVolFetched = expectedVolPath
      ? requestedPaths.some((p) => p.endsWith(expectedVolPath))
      : true;

    report.checks.onDemandHydration = {
      editionId: lastEdition.id,
      firstWorkId: lastEditionFirstWorkId,
      expectedVolumeId: lastEditionFirstVolumeId,
      expectedVolumeFetched: expectedVolFetched,
      sheetProseParas: lastEditionState.sheetProseParas,
      sheetLoadingCount: lastEditionState.sheetLoadingCount,
    };

    if (!expectedVolFetched) {
      report.failures.push(
        `On-demand hydration failed: expected ${expectedVolPath} to be dynamically fetched for "${lastEdition.title}"`
      );
    }
    if (lastEditionState.sheetProseParas === 0 || lastEditionState.sheetLoadingCount > 0) {
      report.failures.push(
        `On-demand hydration prose failed for "${lastEdition.title}" (paras=${lastEditionState.sheetProseParas}, loading=${lastEditionState.sheetLoadingCount})`
      );
    }

    report.checks.lastEdition = Object.assign(
      { id: lastEdition.id, title: lastEdition.title, clicked: clickLastRes.clicked },
      lastEditionState
    );

    if (!clickLastRes.clicked) {
      report.failures.push(`Could not find last edition button "${lastEdition.title}"`);
    }
    if (lastEditionState.nodes !== lastEdition.orderedWorkIds.length) {
      report.failures.push(
        `Last edition "${lastEdition.title}" expected ${lastEdition.orderedWorkIds.length} nodes, got ${lastEditionState.nodes}`
      );
    }
    if (lastEditionState.edges < 1) {
      report.failures.push(`Last edition "${lastEdition.title}" expected >= 1 edge, got 0`);
    }
    if (!lastEditionState.hoverNoHijack) {
      report.failures.push(
        `Hover sweep failed non-hijack assertion on "${lastEdition.title}"`
      );
    }
    if (lastEditionState.overflow1440Atlas) {
      report.failures.push('Horizontal overflow detected in atlas view at 1440x900');
    }

    await runUiFitAudit('atlas', '1440x900');

    // 4. Optional --edition override for screenshot
    if (opts.edition && opts.edition !== lastEdition.title && opts.edition !== lastEdition.id) {
      const overrideClick = await evalJs(`(() => {
        const q = ${JSON.stringify(opts.edition)};
        const tabs = Array.from(document.querySelectorAll('.edition-tabs button'));
        const btn =
          tabs.find((b) => (b.textContent || '').trim() === q) ||
          tabs.find((b) => b.getAttribute('data-edition-id') === q) ||
          tabs.find((b) => (b.textContent || '').includes(q));
        if (btn) btn.click();
        return { clicked: Boolean(btn), label: btn ? (btn.textContent || '').trim() : '' };
      })()`);
      report.checks.snapshotEditionOverride = overrideClick;
      if (!overrideClick.clicked) {
        report.failures.push(`Requested --edition "${opts.edition}" tab not found`);
      }
      await sleep(350);
    } else {
      report.checks.snapshotEdition = snapshotTargetTitle;
    }

    const { data: pngBase64 } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(screenshotPath, Buffer.from(pngBase64, 'base64'));

    // 5. Focused single-work star graph hairball cap (when works.length > 12)
    if (works.length > 12) {
      const starClick = await evalJs(`(() => {
        const tabs = Array.from(document.querySelectorAll('.edition-tabs button'));
        const btn =
          tabs.find((b) => (b.textContent || '').trim() === '单篇星图') ||
          tabs.find((b) => b.getAttribute('data-edition-id') === '');
        if (btn) btn.click();
        return { clicked: Boolean(btn) };
      })()`);
      await sleep(350);
      const starNodes = await evalJs(`document.querySelectorAll('svg [data-node-id]').length`);
      const capOk = starNodes >= 1 && starNodes <= 11;
      report.checks.focusedStarGraph = {
        clicked: starClick.clicked,
        nodes: starNodes,
        hairballCapOk: capOk,
      };
      if (!starClick.clicked) {
        report.failures.push('Could not find "单篇星图" tab');
      }
      if (!capOk) {
        report.failures.push(`Focused star graph expected 1..11 nodes, got ${starNodes}`);
      }
    }

    // 6. Responsive overflow checks at 1280x800 and 390x844
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(200);
    const overflow1280 = await evalJs(
      `document.documentElement.scrollWidth > window.innerWidth`
    );
    report.checks.overflow1280 = overflow1280;
    if (overflow1280) {
      report.failures.push('Horizontal overflow detected at 1280x800');
    }
    await runUiFitAudit('atlas', '1280x800');

    await send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await sleep(250);
    const overflow390 = await evalJs(
      `document.documentElement.scrollWidth > window.innerWidth`
    );
    report.checks.overflow390 = overflow390;
    if (overflow390) {
      report.failures.push('Horizontal overflow detected at 390x844');
    }

    report.cspEvents = (await evalJs(`window.__guwenCspEvents || []`)) || [];

    if (report.consoleErrors.length > 0) {
      report.failures.push(`Console errors: ${report.consoleErrors.length}`);
    }
    if (report.consoleWarnings.length > 0) {
      report.failures.push(`Console warnings: ${report.consoleWarnings.length}`);
    }
    if (report.exceptions.length > 0) {
      report.failures.push(`Runtime exceptions: ${report.exceptions.length}`);
    }
    if (report.failedRequests.length > 0) {
      report.failures.push(`Failed HTTP requests: ${report.failedRequests.length}`);
    }
    if (report.cspLogs.length > 0 || report.cspEvents.length > 0) {
      report.failures.push(
        `CSP violations detected (logs=${report.cspLogs.length}, events=${report.cspEvents.length})`
      );
    }

    report.passed = report.failures.length === 0;
  } finally {
    if (ws) {
      try {
        ws.close();
      } catch (_err) {}
    }
    try {
      chrome.kill();
    } catch (_err) {}
    await new Promise((resolve) => {
      if (chrome.exitCode !== null) return resolve();
      const timer = setTimeout(resolve, 1500);
      chrome.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    server.close();
    await cleanupDirWithRetries(userDataDir);
  }

  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ passed: false, error: err && err.message ? err.message : String(err) }, null, 2));
  process.exitCode = 1;
});
