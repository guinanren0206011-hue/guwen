#!/usr/bin/env node
'use strict';

/**
 * Controlled-vocabulary & philological proofreading gate for the 《古文观止》 corpus.
 *
 * Verifies:
 *   1. Catalog alignment: every work in data/works_sample.json is registered in
 *      data/guwenguanzhi_catalog.json (222 canonical entries or explicitly declared
 *      supplemental seed entries), with matching dynastyId, author (or normalized alias),
 *      and sits in its exact canonical volumeId & canonical order in data/anthologies.json.
 *   2. Exact Han charCount (matching /[\u4e00-\u9fff]/g over concatenated paragraphs[].segments[].content)
 *      AND consistent lengthBandId (short <= 200, medium 201..600, long >= 601).
 *   3. 100% verbatim famousQuotes[].text match inside referenced paragraphs[paragraphIndex].
 *   4. Zero truncation ellipses (……, ...) in original text segments; zero em dashes (—, ——)
 *      in editorNote, colophon, themeSummary, evidence, and summary.
 *   5. Zero forbidden clickbait phrases in editorNote and editions metadata.
 *   6. Every authored work has graph degree >= 1 in data/relations_sample.json (zero orphans).
 *   7. Suspect OCR/OpenCC patterns (from data/philology_rules.json), unlisted non-BMP/CJK Ext-A
 *      notices, GB/T 15834 Chinese quote & bracket balance, edition size cap, and undirected
 *      same-kind duplicate relation detection.
 *   8. Prints a crisp coverage report by volume, dynasty, genre, and relationKind.
 */

const fs = require('fs');
const path = require('path');

const HAN_CHAR_RE = /[\u4e00-\u9fff]/g;
const EM_DASH_RE = /—/;
const ELLIPSIS_RE = /……|\.\.\./;

const FORBIDDEN_CLICKBAIT = [
  '逆境自救',
  '顶级说服术',
  '必看',
  '爆款',
  '干货',
  '底层逻辑',
  '赋能',
];

const AUTHOR_ALIAS_GROUPS = [
  ['晁错', '鼂错', '鼂錯'],
  ['陶渊明', '陶潜', '陶淵明'],
  ['戴圣（辑）', '戴圣', '佚名', '先秦佚名', '礼记'],
  ['刘向（辑）', '刘向', '佚名', '先秦佚名', '战国策'],
  ['刘邦', '汉高祖', '高帝'],
  ['刘恒', '汉文帝', '文帝'],
  ['刘启', '汉景帝', '景帝'],
  ['刘彻', '汉武帝', '武帝'],
  ['刘秀', '汉光武帝', '光武帝'],
  ['苏轼', '苏东坡', '蘇軾'],
  ['苏辙', '蘇轍'],
  ['苏洵', '蘇洵'],
  ['欧阳修', '歐陽修'],
  ['韩愈', '韓愈'],
  ['刘禹锡', '劉禹錫'],
  ['司马迁', '司馬遷'],
  ['司马相如', '司馬相如'],
  ['司马光', '司馬光'],
  ['诸葛亮', '諸葛亮'],
  ['骆宾王', '駱賓王'],
  ['归有光', '歸有光'],
  ['王守仁', '王阳明'],
  ['曾巩', '曾鞏'],
  ['范仲淹'],
  ['柳宗元'],
  ['王羲之'],
  ['杜牧'],
  ['贾谊', '賈誼'],
];

const AUTHOR_CANONICAL_MAP = new Map();
for (const group of AUTHOR_ALIAS_GROUPS) {
  const canonical = group[0];
  for (const name of group) {
    AUTHOR_CANONICAL_MAP.set(name, canonical);
  }
}

function normalizeAuthor(name) {
  if (typeof name !== 'string') return '';
  const trimmed = name.trim();
  return AUTHOR_CANONICAL_MAP.get(trimmed) || trimmed;
}

function readJsonNoBom(filePath, errors) {
  if (!fs.existsSync(filePath)) {
    errors.push(`Missing required file: ${filePath}`);
    return null;
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  if (raw.charCodeAt(0) === 0xFEFF) {
    errors.push(`UTF-8 BOM detected in ${filePath}`);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    errors.push(`Invalid JSON in ${filePath}: ${err.message}`);
    return null;
  }
}

function expectedLengthBand(hanCount) {
  if (hanCount <= 200) return 'short';
  if (hanCount <= 600) return 'medium';
  return 'long';
}

function concatParagraphText(paragraph) {
  if (!paragraph || !Array.isArray(paragraph.segments)) return '';
  return paragraph.segments.map((s) => (s && typeof s.content === 'string' ? s.content : '')).join('');
}

function findClickbait(text) {
  if (typeof text !== 'string' || !text) return [];
  return FORBIDDEN_CLICKBAIT.filter((phrase) => text.includes(phrase));
}

function checkNoEmDash(value, label, errors) {
  if (typeof value === 'string' && EM_DASH_RE.test(value)) {
    errors.push(`Forbidden em dash (—/——) in ${label}`);
  }
}

function checkBalancedPairs(text, openChar, closeChar, label, errors) {
  let depth = 0;
  for (const ch of text) {
    if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth < 0) {
        errors.push(`${label} has unmatched closing "${closeChar}" (pair ${openChar}${closeChar})`);
        return;
      }
    }
  }
  if (depth !== 0) {
    errors.push(`${label} has unbalanced ${openChar}${closeChar} (unclosed depth=${depth})`);
  }
}

function checkChineseQuotesGbt15834(title, paraTexts, tag, errors) {
  // Check title standalone quotes (if any)
  if (typeof title === 'string' && title) {
    checkBalancedPairs(title, '“', '”', `${tag}.title`, errors);
    checkBalancedPairs(title, '‘', '’', `${tag}.title`, errors);
  }

  let doubleDepth = 0;
  let singleDepth = 0;

  for (let pIdx = 0; pIdx < paraTexts.length; pIdx += 1) {
    const chars = Array.from(paraTexts[pIdx]);
    for (let cIdx = 0; cIdx < chars.length; cIdx += 1) {
      const ch = chars[cIdx];
      if (ch === '“') {
        // GB/T 15834: multi-paragraph continuation quote at paragraph start does not increase depth
        if (!(cIdx === 0 && doubleDepth === 1)) {
          doubleDepth += 1;
        }
      } else if (ch === '”') {
        doubleDepth -= 1;
        if (doubleDepth < 0) {
          errors.push(`${tag}.paragraphs[${pIdx}] has unmatched closing double quote "”"`);
          doubleDepth = 0;
        }
      } else if (ch === '‘') {
        // Continuation single quote at start of paragraph (either index 0 or immediately after continuation “)
        const isContSingle =
          singleDepth === 1 && (cIdx === 0 || (cIdx === 1 && chars[0] === '“' && doubleDepth === 1));
        if (!isContSingle) {
          singleDepth += 1;
        }
      } else if (ch === '’') {
        singleDepth -= 1;
        if (singleDepth < 0) {
          errors.push(`${tag}.paragraphs[${pIdx}] has unmatched closing single quote "’"`);
          singleDepth = 0;
        }
      }
    }
  }

  if (doubleDepth !== 0) {
    errors.push(`${tag} has unbalanced double quotes “” (unclosed depth=${doubleDepth} at end of work)`);
  }
  if (singleDepth !== 0) {
    errors.push(`${tag} has unbalanced single quotes ‘’ (unclosed depth=${singleDepth} at end of work)`);
  }
}

function proofreadCorpusDir({ dataDir }) {
  const errors = [];
  const notices = [];

  const catalog = readJsonNoBom(path.join(dataDir, 'guwenguanzhi_catalog.json'), errors);
  const taxonomy = readJsonNoBom(path.join(dataDir, 'taxonomy.json'), errors);
  const anthologies = readJsonNoBom(path.join(dataDir, 'anthologies.json'), errors);
  const editions = readJsonNoBom(path.join(dataDir, 'editions.json'), errors);
  const works = readJsonNoBom(path.join(dataDir, 'works_sample.json'), errors);
  const relations = readJsonNoBom(path.join(dataDir, 'relations_sample.json'), errors);

  const philologyRulesPath = path.join(dataDir, 'philology_rules.json');
  const philologyRules = fs.existsSync(philologyRulesPath)
    ? readJsonNoBom(philologyRulesPath, errors)
    : null;

  if (errors.length > 0) {
    return { ok: false, errors, notices, report: null };
  }

  const editionMaxWorks =
    philologyRules && Number.isInteger(philologyRules.editionMaxWorks)
      ? philologyRules.editionMaxWorks
      : 8;
  const suspectPatterns =
    philologyRules && Array.isArray(philologyRules.suspectPatterns)
      ? philologyRules.suspectPatterns
      : [];
  const allowedNonBmpChars = new Set(
    philologyRules && Array.isArray(philologyRules.allowedNonBmpChars)
      ? philologyRules.allowedNonBmpChars
      : []
  );
  const suspectSingleChars = new Set(
    suspectPatterns
      .map((item) => (item && typeof item.pattern === 'string' ? item.pattern : ''))
      .filter((pat) => Array.from(pat).length === 1)
  );

  // 1. Verify catalog integrity (12 volumes, 222 canonical entries)
  if (!Array.isArray(catalog.volumes) || catalog.volumes.length !== 12) {
    errors.push(`Catalog must define 12 volumes (got ${catalog.volumes ? catalog.volumes.length : 0})`);
  }
  if (!Array.isArray(catalog.entries) || catalog.entries.length !== 222) {
    errors.push(`Catalog must define 222 canonical entries (got ${catalog.entries ? catalog.entries.length : 0})`);
  }

  const canonicalById = new Map();
  const supplementalById = new Map();
  const catalogById = new Map();

  for (const entry of catalog.entries || []) {
    canonicalById.set(entry.workId, entry);
    catalogById.set(entry.workId, entry);
  }
  for (const entry of catalog.supplementalEntries || []) {
    supplementalById.set(entry.workId, entry);
    catalogById.set(entry.workId, entry);
  }

  // Map anthology membership for anth_guwenguanzhi
  const guwenAnth = Array.isArray(anthologies)
    ? anthologies.find((a) => a && a.id === 'anth_guwenguanzhi')
    : null;
  if (!guwenAnth || !Array.isArray(guwenAnth.volumes)) {
    errors.push('anthologies.json missing anthology "anth_guwenguanzhi"');
  }

  const workToAnthVol = new Map();
  const volumeOrderIndex = new Map((catalog.volumes || []).map((v, i) => [v.volumeId, i]));

  if (guwenAnth && Array.isArray(guwenAnth.volumes)) {
    let prevVolOrder = -1;
    for (const vol of guwenAnth.volumes) {
      const volOrd = volumeOrderIndex.get(vol.id);
      if (volOrd === undefined) {
        errors.push(`anth_guwenguanzhi contains unknown volumeId "${vol.id}"`);
      } else {
        if (volOrd <= prevVolOrder) {
          errors.push(`anth_guwenguanzhi volume "${vol.id}" is out of canonical volume order`);
        }
        prevVolOrder = volOrd;
      }

      let prevOrderInVol = -1;
      let sawSupplemental = false;
      for (const wid of vol.workIds || []) {
        if (workToAnthVol.has(wid)) {
          errors.push(`anth_guwenguanzhi duplicates workId "${wid}" across volumes`);
        }
        workToAnthVol.set(wid, vol.id);
        const cat = catalogById.get(wid);
        if (cat) {
          if (cat.orderInVolume !== null && cat.orderInVolume !== undefined) {
            if (sawSupplemental) {
              errors.push(`anth_guwenguanzhi.${vol.id} places canonical work "${wid}" after a supplemental entry`);
            }
            if (cat.orderInVolume <= prevOrderInVol) {
              errors.push(`anth_guwenguanzhi.${vol.id} work "${wid}" is out of canonical orderInVolume`);
            }
            prevOrderInVol = cat.orderInVolume;
          } else {
            sawSupplemental = true;
          }
        }
      }
    }
  }

  // Build relation degree map, check relations em dashes & undirected same-kind duplicates
  const degreeByWork = new Map();
  const relationKindCounts = {};
  for (const rk of taxonomy.relationKinds || []) {
    relationKindCounts[rk.id] = 0;
  }
  const seenDirectedRelations = new Map();
  const reportedUndirectedDuplicates = new Set();

  for (let i = 0; i < (relations || []).length; i += 1) {
    const rel = relations[i];
    if (!rel) continue;
    degreeByWork.set(rel.fromWorkId, (degreeByWork.get(rel.fromWorkId) || 0) + 1);
    degreeByWork.set(rel.toWorkId, (degreeByWork.get(rel.toWorkId) || 0) + 1);
    if (rel.kind in relationKindCounts) {
      relationKindCounts[rel.kind] += 1;
    } else {
      relationKindCounts[rel.kind] = (relationKindCounts[rel.kind] || 0) + 1;
    }
    checkNoEmDash(rel.evidence, `relations[${i}].evidence`, errors);
    checkNoEmDash(rel.summary, `relations[${i}].summary`, errors);

    const dirKey = `${rel.fromWorkId}\0${rel.toWorkId}\0${rel.kind}`;
    const revKey = `${rel.toWorkId}\0${rel.fromWorkId}\0${rel.kind}`;
    if (rel.fromWorkId !== rel.toWorkId && seenDirectedRelations.has(revKey)) {
      const pairKey = `${[rel.fromWorkId, rel.toWorkId].sort().join('\0')}\0${rel.kind}`;
      if (!reportedUndirectedDuplicates.has(pairKey)) {
        reportedUndirectedDuplicates.add(pairKey);
        const prevIdx = seenDirectedRelations.get(revKey);
        errors.push(
          `Undirected duplicate relation of kind "${rel.kind}" between "${rel.fromWorkId}" and "${rel.toWorkId}" (relations[${prevIdx}] and relations[${i}])`
        );
      }
    }
    if (!seenDirectedRelations.has(dirKey)) {
      seenDirectedRelations.set(dirKey, i);
    }
  }

  // Check editions for em dashes, clickbait, and editionMaxWorks cap
  for (let i = 0; i < (editions || []).length; i += 1) {
    const ed = editions[i];
    if (!ed) continue;
    checkNoEmDash(ed.colophon, `editions[${i}](${ed.id}).colophon`, errors);
    checkNoEmDash(ed.themeSummary, `editions[${i}](${ed.id}).themeSummary`, errors);
    checkNoEmDash(ed.summary, `editions[${i}](${ed.id}).summary`, errors);
    for (const field of ['title', 'colophon', 'themeSummary', 'summary']) {
      const hits = findClickbait(ed[field]);
      if (hits.length > 0) {
        errors.push(`Forbidden clickbait phrase (${hits.join(', ')}) in editions[${i}](${ed.id}).${field}`);
      }
    }
    if (Array.isArray(ed.orderedWorkIds) && ed.orderedWorkIds.length > editionMaxWorks) {
      errors.push(
        `editions[${i}](${ed.id}).orderedWorkIds has ${ed.orderedWorkIds.length} works, exceeding editionMaxWorks (${editionMaxWorks})`
      );
    }
  }

  // Coverage tallies
  const volumeStats = new Map();
  for (const v of catalog.volumes || []) {
    volumeStats.set(v.volumeId, {
      volumeId: v.volumeId,
      volumeTitle: v.volumeTitle,
      canonicalTotal: v.workCount,
      canonicalAuthored: 0,
      supplementalAuthored: 0,
      wuOriginalCount: 0,
      deepCritiqueCount: 0,
    });
  }
  let wuOriginalCanonical = 0;
  let deepCritiqueCanonical = 0;
  let deepCritiqueSupplemental = 0;
  const dynastyCounts = {};
  for (const d of taxonomy.dynasties || []) dynastyCounts[d.id] = 0;
  const genreCounts = {};
  for (const g of taxonomy.genres || []) genreCounts[g.id] = 0;

  // 2..6 Check every work
  for (let idx = 0; idx < (works || []).length; idx += 1) {
    const work = works[idx];
    const tag = `works[${idx}](${work && work.id ? work.id : 'unknown'})`;
    if (!work || typeof work !== 'object') {
      errors.push(`${tag} is not an object`);
      continue;
    }

    // Catalog alignment
    const cat = catalogById.get(work.id);
    if (!cat) {
      errors.push(`${tag} "${work.title}" is not registered in data/guwenguanzhi_catalog.json`);
    } else {
      const isSupplemental = supplementalById.has(work.id);
      if (isSupplemental) {
        notices.push(
          `[SUPPLEMENTAL] ${work.id} 《${work.title}》 (${work.author}) attached to ${cat.volumeId}: ${cat.note}`
        );
      }
      if (work.dynastyId !== cat.dynastyId) {
        errors.push(`${tag}.dynastyId "${work.dynastyId}" mismatches catalog "${cat.dynastyId}"`);
      }
      if (normalizeAuthor(work.author) !== normalizeAuthor(cat.author)) {
        errors.push(`${tag}.author "${work.author}" mismatches catalog "${cat.author}"`);
      }
      const anthVol = workToAnthVol.get(work.id);
      if (!anthVol) {
        errors.push(`${tag} is missing from anthologies.json (expected volume "${cat.volumeId}")`);
      } else if (anthVol !== cat.volumeId) {
        errors.push(`${tag} sits in anthology volume "${anthVol}", expected canonical "${cat.volumeId}"`);
      }

      const vs = volumeStats.get(cat.volumeId);
      if (vs) {
        if (isSupplemental) vs.supplementalAuthored += 1;
        else vs.canonicalAuthored += 1;
      }
    }

    // Coverage counts
    dynastyCounts[work.dynastyId] = (dynastyCounts[work.dynastyId] || 0) + 1;
    genreCounts[work.genreId] = (genreCounts[work.genreId] || 0) + 1;

    // Paragraphs, truncation ellipses & exact Han charCount
    const paraTexts = [];
    let totalHanChars = 0;
    const unlistedRareCharLocs = new Map();

    const scanRareChars = (text, locLabel) => {
      if (typeof text !== 'string' || !text) return;
      for (const ch of text) {
        const cp = ch.codePointAt(0);
        const isNonBmp = cp > 0xFFFF;
        const isExtA = cp >= 0x3400 && cp <= 0x4DBF;
        if ((isNonBmp || isExtA) && !suspectSingleChars.has(ch) && !allowedNonBmpChars.has(ch)) {
          if (!unlistedRareCharLocs.has(ch)) {
            unlistedRareCharLocs.set(ch, new Set());
          }
          unlistedRareCharLocs.get(ch).add(locLabel);
        }
      }
    };

    if (typeof work.title === 'string') {
      for (const rule of suspectPatterns) {
        if (rule && typeof rule.pattern === 'string' && rule.pattern && work.title.includes(rule.pattern)) {
          errors.push(
            `${tag}.title contains suspect OCR/OpenCC pattern "${rule.pattern}" (suggest "${rule.suggestion}": ${rule.reason})`
          );
        }
      }
      scanRareChars(work.title, 'title');
    }

    for (let pIdx = 0; pIdx < (work.paragraphs || []).length; pIdx += 1) {
      const para = work.paragraphs[pIdx];
      const fullText = concatParagraphText(para);
      paraTexts.push(fullText);

      if (ELLIPSIS_RE.test(fullText)) {
        errors.push(`${tag}.paragraphs[${pIdx}] contains forbidden truncation ellipsis (…… or ...)`);
      }
      for (const rule of suspectPatterns) {
        if (rule && typeof rule.pattern === 'string' && rule.pattern && fullText.includes(rule.pattern)) {
          errors.push(
            `${tag}.paragraphs[${pIdx}] contains suspect OCR/OpenCC pattern "${rule.pattern}" (suggest "${rule.suggestion}": ${rule.reason})`
          );
        }
      }
      scanRareChars(fullText, `paragraphs[${pIdx}]`);

      const matches = fullText.match(HAN_CHAR_RE);
      totalHanChars += matches ? matches.length : 0;
    }

    for (const [ch, locs] of unlistedRareCharLocs.entries()) {
      const cp = ch.codePointAt(0);
      const hex = cp.toString(16).toUpperCase().padStart(4, '0');
      const block = cp > 0xFFFF ? 'non-BMP' : 'CJK Ext-A';
      notices.push(
        `[RARE_CHAR] ${work.id} 《${work.title}》 (${Array.from(locs).join(', ')}): unlisted ${block} char "${ch}" (U+${hex})`
      );
    }

    // GB/T 15834 Chinese quotation & bracket balance
    const fullWorkText = [typeof work.title === 'string' ? work.title : '', ...paraTexts].join('\n');
    checkBalancedPairs(fullWorkText, '《', '》', tag, errors);
    checkBalancedPairs(fullWorkText, '（', '）', tag, errors);
    checkChineseQuotesGbt15834(work.title, paraTexts, tag, errors);

    if (work.charCount !== totalHanChars) {
      errors.push(
        `${tag}.charCount mismatch: declared ${work.charCount}, actual Han char count [\\u4e00-\\u9fff] is ${totalHanChars}`
      );
    }

    const expectedBand = expectedLengthBand(totalHanChars);
    if (work.lengthBandId !== expectedBand) {
      errors.push(
        `${tag}.lengthBandId mismatch: declared "${work.lengthBandId}", expected "${expectedBand}" for ${totalHanChars} Han chars`
      );
    }

    // 100% verbatim famousQuotes match
    for (let qIdx = 0; qIdx < (work.famousQuotes || []).length; qIdx += 1) {
      const quote = work.famousQuotes[qIdx];
      if (!quote || typeof quote.text !== 'string' || !Number.isInteger(quote.paragraphIndex)) {
        errors.push(`${tag}.famousQuotes[${qIdx}] malformed`);
        continue;
      }
      const targetPara = paraTexts[quote.paragraphIndex];
      if (targetPara === undefined) {
        errors.push(`${tag}.famousQuotes[${qIdx}].paragraphIndex ${quote.paragraphIndex} out of range`);
      } else if (!targetPara.includes(quote.text)) {
        errors.push(
          `${tag}.famousQuotes[${qIdx}] is not a verbatim substring of paragraphs[${quote.paragraphIndex}]: "${quote.text}"`
        );
      }
    }

    // Em dash & clickbait in editorNote / summary
    checkNoEmDash(work.editorNote, `${tag}.editorNote`, errors);
    checkNoEmDash(work.summary, `${tag}.summary`, errors);
    const cbHits = findClickbait(work.editorNote);
    if (cbHits.length > 0) {
      errors.push(`${tag}.editorNote contains forbidden clickbait phrase(s): ${cbHits.join(', ')}`);
    }

    // Critique checks (em dashes, forbidden clickbait, coverage counts)
    if (work.critique && typeof work.critique === 'object' && !Array.isArray(work.critique)) {
      const c = work.critique;
      const checkCritiqueText = (val, fieldLabel) => {
        if (typeof val !== 'string' || !val) return;
        checkNoEmDash(val, `${tag}.critique.${fieldLabel}`, errors);
        const hits = findClickbait(val);
        if (hits.length > 0) {
          errors.push(`${tag}.critique.${fieldLabel} contains forbidden clickbait phrase(s): ${hits.join(', ')}`);
        }
      };

      checkCritiqueText(c.wuOriginal, 'wuOriginal');
      checkCritiqueText(c.thesis, 'thesis');
      checkCritiqueText(c.genreCraft, 'genreCraft');
      checkCritiqueText(c.frontierLens, 'frontierLens');
      checkCritiqueText(c.furtherReading, 'furtherReading');

      if (Array.isArray(c.moves)) {
        for (let mIdx = 0; mIdx < c.moves.length; mIdx += 1) {
          const mv = c.moves[mIdx];
          if (!mv || typeof mv !== 'object') continue;
          checkCritiqueText(mv.technique, `moves[${mIdx}].technique`);
          checkCritiqueText(mv.analysis, `moves[${mIdx}].analysis`);
        }
      }
      if (Array.isArray(c.classicalRefs)) {
        for (let rIdx = 0; rIdx < c.classicalRefs.length; rIdx += 1) {
          const ref = c.classicalRefs[rIdx];
          if (!ref || typeof ref !== 'object') continue;
          checkCritiqueText(ref.critic, `classicalRefs[${rIdx}].critic`);
          checkCritiqueText(ref.source, `classicalRefs[${rIdx}].source`);
          checkCritiqueText(ref.point, `classicalRefs[${rIdx}].point`);
        }
      }

      const hasWu = typeof c.wuOriginal === 'string' && c.wuOriginal.trim().length > 0;
      const hasDeep =
        typeof c.thesis === 'string' &&
        c.thesis.trim().length > 0 &&
        Array.isArray(c.moves) &&
        c.moves.length >= 2 &&
        typeof c.genreCraft === 'string' &&
        c.genreCraft.trim().length > 0 &&
        typeof c.frontierLens === 'string' &&
        c.frontierLens.trim().length > 0;

      if (cat) {
        const isSup = supplementalById.has(work.id);
        const vs = volumeStats.get(cat.volumeId);
        if (!isSup) {
          if (hasWu) {
            wuOriginalCanonical += 1;
            if (vs) vs.wuOriginalCount += 1;
          }
          if (hasDeep) {
            deepCritiqueCanonical += 1;
            if (vs) vs.deepCritiqueCount += 1;
          }
        } else if (hasDeep) {
          deepCritiqueSupplemental += 1;
        }
      }
    }

    // Graph degree >= 1 (zero orphans)
    const deg = degreeByWork.get(work.id) || 0;
    if (deg < 1) {
      errors.push(`${tag} is an isolated graph orphan (degree=0 in relations_sample.json)`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    notices,
    report: {
      totalWorks: works.length,
      canonicalAuthored: Array.from(volumeStats.values()).reduce((a, v) => a + v.canonicalAuthored, 0),
      canonicalTotal: catalog.entries.length,
      supplementalAuthored: Array.from(volumeStats.values()).reduce((a, v) => a + v.supplementalAuthored, 0),
      wuOriginalCoverage: wuOriginalCanonical,
      deepCritiqueCoverage: deepCritiqueCanonical,
      deepCritiqueSupplemental,
      volumes: Array.from(volumeStats.values()),
      dynastyCounts,
      genreCounts,
      relationKindCounts,
    },
  };
}

function parseArgs(argv) {
  const repoRoot = path.resolve(__dirname, '../..');
  let dataDir = path.join(repoRoot, 'data');
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dir' && i + 1 < argv.length) {
      dataDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (!argv[i].startsWith('-')) {
      dataDir = path.resolve(argv[i]);
    }
  }
  return { dataDir };
}

function printReport(report, notices) {
  console.log('=== Guwen Proofread Coverage Report ===');
  console.log(
    `Canonical Progress: ${report.canonicalAuthored}/${report.canonicalTotal} ` +
      `(${((report.canonicalAuthored / report.canonicalTotal) * 100).toFixed(1)}%)` +
      (report.supplementalAuthored > 0 ? ` + ${report.supplementalAuthored} supplemental` : '') +
      ` | Total Authored: ${report.totalWorks}`
  );
  console.log(
    `wuOriginalCoverage: ${report.wuOriginalCoverage} / ${report.canonicalTotal} | ` +
      `deepCritiqueCoverage: ${report.deepCritiqueCoverage} / ${report.canonicalTotal}` +
      (report.deepCritiqueSupplemental > 0 ? ` (+${report.deepCritiqueSupplemental} sup)` : '')
  );
  console.log('\nBy Volume:');
  for (const v of report.volumes) {
    const pct = ((v.canonicalAuthored / v.canonicalTotal) * 100).toFixed(1).padStart(5);
    const sup = v.supplementalAuthored > 0 ? ` (+${v.supplementalAuthored} sup)` : '';
    const deep = ` | wu=${String(v.wuOriginalCount).padStart(2)}/${String(v.canonicalTotal).padStart(2)}, deep=${String(v.deepCritiqueCount).padStart(2)}/${String(v.canonicalTotal).padStart(2)}`;
    console.log(
      `  ${v.volumeId} ${v.volumeTitle.padEnd(8, '　')} : ${String(v.canonicalAuthored).padStart(2)}/${String(v.canonicalTotal).padStart(2)} (${pct}%)${sup}${deep}`
    );
  }

  const fmtCounts = (obj) =>
    Object.entries(obj)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${k}=${n}`)
      .join(', ');

  console.log(`\nBy Dynasty      : ${fmtCounts(report.dynastyCounts)}`);
  console.log(`By Genre        : ${fmtCounts(report.genreCounts)}`);
  console.log(`By RelationKind : ${fmtCounts(report.relationKindCounts)}`);

  if (notices.length > 0) {
    console.log('\nPhilological Notices:');
    for (const note of notices) {
      console.log(`  - ${note}`);
    }
  }
}

function main() {
  const { dataDir } = parseArgs(process.argv.slice(2));
  const result = proofreadCorpusDir({ dataDir });

  if (result.report) {
    printReport(result.report, result.notices);
  }

  if (!result.ok) {
    console.error(`\nPROOFREAD FAIL (${result.errors.length} error${result.errors.length === 1 ? '' : 's'})`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `\nPROOFREAD PASS (works=${result.report.totalWorks}, canonical=${result.report.canonicalAuthored}/${result.report.canonicalTotal}, errors=0)`
  );
  process.exit(0);
}

if (require.main === module) {
  main();
}

module.exports = {
  proofreadCorpusDir,
  normalizeAuthor,
  expectedLengthBand,
  FORBIDDEN_CLICKBAIT,
};
