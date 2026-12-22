#!/usr/bin/env node
'use strict';

/**
 * Deterministic candidate relation suggester for 《古文观止》 volumes and works.
 *
 * Reads data/works_sample.json (merged with any uncompiled data/volumes/vol_NN.json)
 * and data/relations_sample.json, scores candidate pairs by shared author, placeIds,
 * genreId, topicIds, purposeIds, dynastyId, and chronological proximity, and suggests
 * a plausible relationKind hint for each top candidate.
 *
 * Usage:
 *   node scripts/guwen/suggest_relations.js --volume 9 --top 3
 *   node scripts/guwen/suggest_relations.js --volume 10 --max-degree 1 --top 5
 *   node scripts/guwen/suggest_relations.js --works w_v09_01,w_v09_02 --top 5
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');

function parseArgs(argv) {
  const opts = {
    volume: null,
    works: [],
    maxDegree: 99,
    top: 5,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--volume' && argv[i + 1]) {
      opts.volume = argv[++i];
    } else if (arg.startsWith('--volume=')) {
      opts.volume = arg.slice('--volume='.length);
    } else if (arg === '--works' && argv[i + 1]) {
      opts.works = argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg.startsWith('--works=')) {
      opts.works = arg
        .slice('--works='.length)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === '--max-degree' && argv[i + 1]) {
      opts.maxDegree = Number(argv[++i]);
    } else if (arg.startsWith('--max-degree=')) {
      opts.maxDegree = Number(arg.slice('--max-degree='.length));
    } else if (arg === '--top' && argv[i + 1]) {
      opts.top = Number(argv[++i]);
    } else if (arg.startsWith('--top=')) {
      opts.top = Number(arg.slice('--top='.length));
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/guwen/suggest_relations.js [--volume <N>] [--works <id1,id2>] [--max-degree <N>] [--top <N>]'
      );
      process.exit(0);
    }
  }
  if (!Number.isFinite(opts.maxDegree) || opts.maxDegree < 0) opts.maxDegree = 99;
  if (!Number.isFinite(opts.top) || opts.top <= 0) opts.top = 5;
  return opts;
}

function readJsonIfExists(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return null;
  const raw = fs.readFileSync(full, 'utf8');
  if (raw.charCodeAt(0) === 0xFEFF) {
    throw new Error(`UTF-8 BOM detected in ${relPath}`);
  }
  return JSON.parse(raw);
}

function normalizeVolumeId(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = String(raw).trim();
  const m = s.match(/^(?:vol_)?(\d{1,2})$/i);
  if (!m) {
    throw new Error(`Invalid --volume value "${raw}". Expected 1..12 or vol_01..vol_12.`);
  }
  const num = Number(m[1]);
  if (num < 1 || num > 12) {
    throw new Error(`Volume number out of range (1..12): ${num}`);
  }
  return `vol_${String(num).padStart(2, '0')}`;
}

function intersect(arrA, arrB) {
  if (!Array.isArray(arrA) || !Array.isArray(arrB) || arrA.length === 0 || arrB.length === 0) {
    return [];
  }
  const setB = new Set(arrB);
  const res = [];
  for (const item of arrA) {
    if (setB.has(item) && !res.includes(item)) res.push(item);
  }
  return res;
}

function scorePair(a, b) {
  let score = 0;
  const reasons = [];

  const sameAuthor =
    typeof a.author === 'string' &&
    typeof b.author === 'string' &&
    a.author.trim().length > 0 &&
    a.author.trim() === b.author.trim();
  if (sameAuthor) {
    score += 5;
    reasons.push(`author:${a.author.trim()}(+5)`);
  }

  const sharedPlaces = intersect(a.placeIds, b.placeIds);
  if (sharedPlaces.length > 0) {
    const pts = sharedPlaces.length * 4;
    score += pts;
    reasons.push(`place:${sharedPlaces.join(',')}(+${pts})`);
  }

  const sameGenre = Boolean(a.genreId && b.genreId && a.genreId === b.genreId);
  if (sameGenre) {
    score += 2;
    reasons.push(`genre:${a.genreId}(+2)`);
  }

  const sharedTopics = intersect(a.topicIds, b.topicIds);
  if (sharedTopics.length > 0) {
    const pts = sharedTopics.length * 2;
    score += pts;
    reasons.push(`topic:${sharedTopics.join(',')}(+${pts})`);
  }

  const sharedPurposes = intersect(a.purposeIds, b.purposeIds);
  if (sharedPurposes.length > 0) {
    const pts = sharedPurposes.length * 1.5;
    score += pts;
    reasons.push(`purpose:${sharedPurposes.join(',')}(+${pts})`);
  }

  const sameDynasty = Boolean(a.dynastyId && b.dynastyId && a.dynastyId === b.dynastyId);
  if (sameDynasty) {
    score += 1;
    reasons.push(`dynasty:${a.dynastyId}(+1)`);
  }

  const hasYears = Number.isFinite(a.yearApprox) && Number.isFinite(b.yearApprox);
  const yearDiff = hasYears ? Math.abs(a.yearApprox - b.yearApprox) : Infinity;
  const closeInTime = yearDiff <= 50;
  if (closeInTime) {
    score += 1.5;
    reasons.push(`yearDiff:${yearDiff}(+1.5)`);
  }

  let suggestedKind = 'echoes_motif';
  if (
    (sharedPlaces.length > 0 && closeInTime) ||
    (sameDynasty &&
      yearDiff <= 25 &&
      (sharedTopics.includes('xingwang_de_shi') ||
        sharedTopics.includes('waijiao_lubing') ||
        sharedTopics.includes('minxin_shemi')))
  ) {
    suggestedKind = 'same_event';
  } else if (
    sameAuthor ||
    (sameDynasty &&
      closeInTime &&
      (sharedPurposes.includes('shiyou_wentong') ||
        sharedPurposes.includes('aiji_huairen') ||
        a.genreId === 'shudu' ||
        b.genreId === 'shudu'))
  ) {
    suggestedKind = 'mentor_peer';
  } else if (
    (sameGenre && !sameDynasty) ||
    sharedTopics.includes('wenti_yanjin')
  ) {
    suggestedKind = 'genre_lineage';
  } else {
    suggestedKind = 'echoes_motif';
  }

  return { score, suggestedKind, reasons };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const targetVolId = normalizeVolumeId(opts.volume);

  const compiledWorks = readJsonIfExists('data/works_sample.json') || [];
  const relations = readJsonIfExists('data/relations_sample.json') || [];
  const anthologies = readJsonIfExists('data/anthologies.json') || [];
  const catalog = readJsonIfExists('data/guwenguanzhi_catalog.json');

  const worksMap = new Map();
  for (const w of compiledWorks) {
    if (w && w.id) worksMap.set(w.id, w);
  }

  // Merge uncompiled works from data/volumes/vol_*.json (and prioritize target volume file if present)
  const volumesDir = path.join(ROOT, 'data', 'volumes');
  if (fs.existsSync(volumesDir)) {
    const volFiles = fs
      .readdirSync(volumesDir)
      .filter((f) => /^vol_\d{2}\.json$/i.test(f))
      .sort();
    for (const file of volFiles) {
      const volWorks = readJsonIfExists(path.join('data', 'volumes', file));
      if (!Array.isArray(volWorks)) continue;
      for (const w of volWorks) {
        if (w && w.id && !worksMap.has(w.id)) {
          worksMap.set(w.id, w);
        }
      }
    }
  }

  const allWorks = Array.from(worksMap.values());

  // Compute degree and existing undirected edge pairs
  const degreeById = new Map();
  const connectedPairs = new Set();
  for (const w of allWorks) {
    degreeById.set(w.id, 0);
  }
  for (const rel of relations) {
    if (!rel || !rel.fromWorkId || !rel.toWorkId) continue;
    degreeById.set(rel.fromWorkId, (degreeById.get(rel.fromWorkId) || 0) + 1);
    degreeById.set(rel.toWorkId, (degreeById.get(rel.toWorkId) || 0) + 1);
    connectedPairs.add(`${rel.fromWorkId}||${rel.toWorkId}`);
    connectedPairs.add(`${rel.toWorkId}||${rel.fromWorkId}`);
  }

  // Select target works
  let targetIds = [];
  if (opts.works.length > 0) {
    targetIds = opts.works.filter((id) => {
      if (!worksMap.has(id)) {
        console.error(`WARN: workId "${id}" not found in compiled or volume corpus.`);
        return false;
      }
      return true;
    });
  } else if (targetVolId) {
    const volIdSet = new Set();
    const volFileWorks = readJsonIfExists(path.join('data', 'volumes', `${targetVolId}.json`));
    if (Array.isArray(volFileWorks)) {
      for (const w of volFileWorks) {
        if (w && w.id) volIdSet.add(w.id);
      }
    }
    const primaryAnth = Array.isArray(anthologies) && anthologies[0];
    if (primaryAnth && Array.isArray(primaryAnth.volumes)) {
      const volObj = primaryAnth.volumes.find((v) => v.id === targetVolId);
      if (volObj && Array.isArray(volObj.workIds)) {
        for (const wid of volObj.workIds) {
          if (worksMap.has(wid)) volIdSet.add(wid);
        }
      }
    }
    if (catalog && Array.isArray(catalog.entries)) {
      for (const entry of catalog.entries) {
        if (entry.volumeId === targetVolId && worksMap.has(entry.workId)) {
          volIdSet.add(entry.workId);
        }
      }
    }
    targetIds = Array.from(volIdSet);
  } else {
    targetIds = allWorks.map((w) => w.id);
  }

  const filteredTargets = targetIds
    .map((id) => worksMap.get(id))
    .filter((w) => w && (degreeById.get(w.id) || 0) <= opts.maxDegree);

  const scopeLabel = opts.works.length > 0
    ? `works=${opts.works.join(',')}`
    : targetVolId
      ? `volume=${targetVolId}`
      : 'all';

  console.log(
    `Candidate Relation Suggestions (${scopeLabel}, max-degree=${opts.maxDegree}, top=${opts.top}, corpus=${allWorks.length} works, edges=${relations.length})`
  );
  console.log('='.repeat(96));

  if (filteredTargets.length === 0) {
    console.log('No target works matched the specified filters.');
    return;
  }

  for (const target of filteredTargets) {
    const deg = degreeById.get(target.id) || 0;
    const candidates = [];
    for (const cand of allWorks) {
      if (cand.id === target.id) continue;
      if (connectedPairs.has(`${target.id}||${cand.id}`)) continue;
      const scored = scorePair(target, cand);
      if (scored.score > 0) {
        candidates.push({
          work: cand,
          degree: degreeById.get(cand.id) || 0,
          score: scored.score,
          suggestedKind: scored.suggestedKind,
          reasons: scored.reasons,
        });
      }
    }

    candidates.sort((x, y) => {
      if (y.score !== x.score) return y.score - x.score;
      return x.work.id.localeCompare(y.work.id);
    });

    const topCands = candidates.slice(0, opts.top);
    console.log(
      `\n[${target.id}] ${target.author}《${target.title}》 (dynasty=${target.dynastyId}, genre=${target.genreId}, deg=${deg})`
    );
    if (topCands.length === 0) {
      console.log('  (no unconnected candidates with score > 0)');
      continue;
    }
    console.log(
      `  ${'Rank'.padEnd(5)} ${'Score'.padEnd(6)} ${'Kind'.padEnd(15)} ${'Candidate'.padEnd(28)} ${'Deg'.padEnd(4)} Signals`
    );
    topCands.forEach((c, idx) => {
      const label = `${c.work.id} ${c.work.author}《${c.work.title}》`;
      const scoreStr = Number.isInteger(c.score) ? String(c.score) : c.score.toFixed(1);
      console.log(
        `  ${String(idx + 1).padEnd(5)} ${scoreStr.padEnd(6)} ${c.suggestedKind.padEnd(15)} ${label.padEnd(28)} ${String(c.degree).padEnd(4)} ${c.reasons.join(', ')}`
      );
    });
  }
}

try {
  main();
} catch (err) {
  console.error(`ERROR: ${err && err.message ? err.message : String(err)}`);
  process.exitCode = 1;
}
