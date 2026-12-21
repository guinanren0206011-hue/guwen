#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { validateCorpus } = require('../../js/guwen/schema.js');

const MAX_MEDIA_BYTES = 153600;
const CORPUS_FILES = {
  taxonomy: 'taxonomy.json',
  anthologies: 'anthologies.json',
  editions: 'editions.json',
  places: 'places_sample.json',
  works: 'works_sample.json',
  relations: 'relations_sample.json'
};

function readJsonFile(filePath, errors) {
  if (!fs.existsSync(filePath)) {
    errors.push(`Missing required data file: ${filePath}`);
    return null;
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (raw.charCodeAt(0) === 0xFEFF) {
      errors.push(`File must be UTF-8 without BOM: ${filePath}`);
    }
    return JSON.parse(raw);
  } catch (err) {
    errors.push(`Failed to parse JSON in ${filePath}: ${err.message}`);
    return null;
  }
}

function validateCorpusDir({ dataDir, repoRoot }) {
  const errors = [];
  const bundle = {};

  for (const [key, filename] of Object.entries(CORPUS_FILES)) {
    bundle[key] = readJsonFile(path.join(dataDir, filename), errors);
  }

  if (errors.length > 0) {
    return { ok: false, errors, stats: null, mediaChecked: 0 };
  }

  const result = validateCorpus(bundle);
  errors.push(...result.errors);

  let mediaChecked = 0;
  const resolvedRoot = path.resolve(repoRoot);
  if (Array.isArray(bundle.places)) {
    bundle.places.forEach((place, idx) => {
      const relPath = place && place.media && typeof place.media.path === 'string'
        ? place.media.path.trim()
        : '';
      if (!relPath || !relPath.startsWith('assets/places/') || relPath.includes('..') || relPath.includes('\\')) {
        return;
      }

      const fullPath = path.resolve(resolvedRoot, relPath);
      const relativeFromRoot = path.relative(resolvedRoot, fullPath);
      if (relativeFromRoot.startsWith('..') || path.isAbsolute(relativeFromRoot)) {
        errors.push(`places[${idx}].media.path escapes repo root: ${relPath}`);
        return;
      }

      mediaChecked += 1;
      if (!fs.existsSync(fullPath)) {
        errors.push(`places[${idx}].media.path file not found on disk: ${relPath}`);
        return;
      }

      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) {
        errors.push(`places[${idx}].media.path is not a regular file: ${relPath}`);
        return;
      }
      if (stat.size === 0) {
        errors.push(`places[${idx}].media.path file is empty: ${relPath}`);
      } else if (stat.size > MAX_MEDIA_BYTES) {
        errors.push(`places[${idx}].media.path exceeds ${MAX_MEDIA_BYTES} bytes (${stat.size} bytes): ${relPath}`);
      }
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    stats: result.stats,
    mediaChecked
  };
}

function parseArgs(argv) {
  const repoRoot = path.resolve(__dirname, '../..');
  let dataDir = path.join(repoRoot, 'data');
  let customRoot = repoRoot;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir' && i + 1 < argv.length) {
      dataDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === '--root' && i + 1 < argv.length) {
      customRoot = path.resolve(argv[i + 1]);
      i += 1;
    } else if (!arg.startsWith('-')) {
      dataDir = path.resolve(arg);
    }
  }

  return { dataDir, repoRoot: customRoot };
}

function main() {
  const { dataDir, repoRoot } = parseArgs(process.argv.slice(2));
  const result = validateCorpusDir({ dataDir, repoRoot });

  if (!result.ok) {
    console.error(`FAIL (${result.errors.length} error${result.errors.length === 1 ? '' : 's'})`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const s = result.stats;
  console.log(
    `PASS (works=${s.works}, places=${s.places}, editions=${s.editions}, anthologies=${s.anthologies}, relations=${s.relations}, media=${result.mediaChecked})`
  );
  process.exit(0);
}

if (require.main === module) {
  main();
}

module.exports = {
  MAX_MEDIA_BYTES,
  CORPUS_FILES,
  validateCorpusDir
};
