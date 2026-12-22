(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.GuwenSchema = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  const TAXONOMY_KEYS = [
    'dynasties',
    'genres',
    'purposes',
    'topics',
    'relationKinds',
    'difficulties',
    'lengthBands',
    'placeMediaKinds'
  ];

  const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  const EXTERNAL_URL_RE = /^(https?:)?\/\//i;
  const PLACE_MEDIA_PREFIX = 'assets/places/';
  const PLACE_MEDIA_EXT = '.webp';
  const MAX_EVIDENCE_LENGTH = 30;
  const MIN_SKELETON_ITEMS = 3;
  const MAX_SKELETON_ITEMS = 6;
  const DEFAULT_EGO_MAX_NODES = 18;

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) {
      return '';
    }
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function validateTaxonomy(taxonomy) {
    const errors = [];
    if (!isPlainObject(taxonomy)) {
      return { ok: false, errors: ['taxonomy must be a plain object'] };
    }

    for (const key of TAXONOMY_KEYS) {
      const list = taxonomy[key];
      if (!Array.isArray(list) || list.length === 0) {
        errors.push(`taxonomy.${key} must be a non-empty array`);
        continue;
      }

      const seenIds = new Set();
      list.forEach((item, idx) => {
        const prefix = `taxonomy.${key}[${idx}]`;
        if (!isPlainObject(item)) {
          errors.push(`${prefix} must be an object`);
          return;
        }
        if (!isNonEmptyString(item.id)) {
          errors.push(`${prefix}.id must be a non-empty string`);
        } else if (seenIds.has(item.id)) {
          errors.push(`${prefix}.id "${item.id}" is duplicated`);
        } else {
          seenIds.add(item.id);
        }
        if (!isNonEmptyString(item.label)) {
          errors.push(`${prefix}.label must be a non-empty string`);
        }

        if (key === 'dynasties') {
          if (!isFiniteNumber(item.order)) {
            errors.push(`${prefix}.order must be a finite number`);
          }
          if (!isNonEmptyString(item.span)) {
            errors.push(`${prefix}.span must be a non-empty string`);
          }
        }

        if (key === 'relationKinds') {
          if (typeof item.color !== 'string' || !HEX_COLOR_RE.test(item.color)) {
            errors.push(`${prefix}.color must be a 6-digit hex color`);
          }
          if (!isNonEmptyString(item.description)) {
            errors.push(`${prefix}.description must be a non-empty string`);
          }
        }
      });
    }

    return { ok: errors.length === 0, errors };
  }

  function toIdSet(list) {
    const set = new Set();
    if (Array.isArray(list)) {
      for (const item of list) {
        if (isPlainObject(item) && isNonEmptyString(item.id)) {
          set.add(item.id);
        }
      }
    }
    return set;
  }

  function validatePlaceMedia(media, prefix, mediaKindSet, errors) {
    if (!isPlainObject(media)) {
      errors.push(`${prefix}.media must be an object`);
      return;
    }

    if (!isNonEmptyString(media.path)) {
      errors.push(`${prefix}.media.path must be a non-empty string`);
    } else {
      const p = media.path.trim();
      if (EXTERNAL_URL_RE.test(p) || /^data:/i.test(p)) {
        errors.push(`${prefix}.media.path must not be an external hotlink or data URI: "${p}"`);
      } else if (p.includes('\\') || p.includes('..')) {
        errors.push(`${prefix}.media.path must be a clean relative path without traversal: "${p}"`);
      } else if (!p.startsWith(PLACE_MEDIA_PREFIX) || !p.endsWith(PLACE_MEDIA_EXT) || p.length <= PLACE_MEDIA_PREFIX.length + PLACE_MEDIA_EXT.length) {
        errors.push(`${prefix}.media.path must start with "${PLACE_MEDIA_PREFIX}" and end with "${PLACE_MEDIA_EXT}": "${p}"`);
      }
    }

    if (!isNonEmptyString(media.kind) || !mediaKindSet.has(media.kind)) {
      errors.push(`${prefix}.media.kind "${media.kind}" is not in taxonomy.placeMediaKinds`);
    }
    if (!isNonEmptyString(media.caption)) {
      errors.push(`${prefix}.media.caption must be a non-empty string`);
    }
    if (!isNonEmptyString(media.author)) {
      errors.push(`${prefix}.media.author must be a non-empty string`);
    }
    if (!isNonEmptyString(media.sourceUrl)) {
      errors.push(`${prefix}.media.sourceUrl must be a non-empty string`);
    }
    if (!isNonEmptyString(media.license)) {
      errors.push(`${prefix}.media.license must be a non-empty string`);
    }
  }

  function validateCorpus(bundle) {
    const errors = [];
    const emptyStats = {
      works: 0,
      places: 0,
      anthologies: 0,
      editions: 0,
      relations: 0,
      relationKindCounts: {},
      dynastyCounts: {}
    };

    if (!isPlainObject(bundle)) {
      return { ok: false, errors: ['corpus bundle must be a plain object'], stats: emptyStats };
    }

    const { taxonomy, anthologies, editions, places, works, relations } = bundle;
    const taxResult = validateTaxonomy(taxonomy);
    if (!taxResult.ok) {
      errors.push(...taxResult.errors);
    }

    const vocab = {
      dynasties: toIdSet(taxonomy && taxonomy.dynasties),
      genres: toIdSet(taxonomy && taxonomy.genres),
      purposes: toIdSet(taxonomy && taxonomy.purposes),
      topics: toIdSet(taxonomy && taxonomy.topics),
      relationKinds: toIdSet(taxonomy && taxonomy.relationKinds),
      difficulties: toIdSet(taxonomy && taxonomy.difficulties),
      lengthBands: toIdSet(taxonomy && taxonomy.lengthBands),
      placeMediaKinds: toIdSet(taxonomy && taxonomy.placeMediaKinds)
    };

    if (!Array.isArray(places)) errors.push('places must be an array');
    if (!Array.isArray(works)) errors.push('works must be an array');
    if (!Array.isArray(anthologies)) errors.push('anthologies must be an array');
    if (!Array.isArray(editions)) errors.push('editions must be an array');
    if (!Array.isArray(relations)) errors.push('relations must be an array');

    const placeIds = new Set();
    if (Array.isArray(places)) {
      places.forEach((place, idx) => {
        const prefix = `places[${idx}]`;
        if (!isPlainObject(place)) {
          errors.push(`${prefix} must be an object`);
          return;
        }
        if (!isNonEmptyString(place.id)) {
          errors.push(`${prefix}.id must be a non-empty string`);
        } else if (placeIds.has(place.id)) {
          errors.push(`${prefix}.id "${place.id}" is duplicated`);
        } else {
          placeIds.add(place.id);
        }
        if (!isNonEmptyString(place.name)) {
          errors.push(`${prefix}.name must be a non-empty string`);
        }
        if (place.coords !== undefined) {
          if (!Array.isArray(place.coords) || place.coords.length !== 2 || !isFiniteNumber(place.coords[0]) || !isFiniteNumber(place.coords[1])) {
            errors.push(`${prefix}.coords must be a [lng, lat] finite number pair when provided`);
          }
        }
        validatePlaceMedia(place.media, prefix, vocab.placeMediaKinds, errors);
      });
    }

    const workIds = new Set();
    const dynastyCounts = {};
    if (Array.isArray(works)) {
      works.forEach((work, idx) => {
        const prefix = `works[${idx}]`;
        if (!isPlainObject(work)) {
          errors.push(`${prefix} must be an object`);
          return;
        }
        if (!isNonEmptyString(work.id)) {
          errors.push(`${prefix}.id must be a non-empty string`);
        } else if (workIds.has(work.id)) {
          errors.push(`${prefix}.id "${work.id}" is duplicated`);
        } else {
          workIds.add(work.id);
        }
        if (!isNonEmptyString(work.title)) {
          errors.push(`${prefix}.title must be a non-empty string`);
        }
        if (!isNonEmptyString(work.author)) {
          errors.push(`${prefix}.author must be a non-empty string`);
        }
        if (!isNonEmptyString(work.dynastyId) || !vocab.dynasties.has(work.dynastyId)) {
          errors.push(`${prefix}.dynastyId "${work.dynastyId}" is not in taxonomy.dynasties`);
        } else {
          dynastyCounts[work.dynastyId] = (dynastyCounts[work.dynastyId] || 0) + 1;
        }
        if (!isNonEmptyString(work.genreId) || !vocab.genres.has(work.genreId)) {
          errors.push(`${prefix}.genreId "${work.genreId}" is not in taxonomy.genres`);
        }

        if (!Array.isArray(work.purposeIds) || work.purposeIds.length === 0) {
          errors.push(`${prefix}.purposeIds must be a non-empty array`);
        } else {
          const seenPurposes = new Set();
          work.purposeIds.forEach((pid, pIdx) => {
            if (!isNonEmptyString(pid) || !vocab.purposes.has(pid)) {
              errors.push(`${prefix}.purposeIds[${pIdx}] "${pid}" is not in taxonomy.purposes`);
            } else if (seenPurposes.has(pid)) {
              errors.push(`${prefix}.purposeIds[${pIdx}] "${pid}" is duplicated`);
            } else {
              seenPurposes.add(pid);
            }
          });
        }

        if (!Array.isArray(work.topicIds) || work.topicIds.length === 0) {
          errors.push(`${prefix}.topicIds must be a non-empty array`);
        } else {
          const seenTopics = new Set();
          work.topicIds.forEach((tid, tIdx) => {
            if (!isNonEmptyString(tid) || !vocab.topics.has(tid)) {
              errors.push(`${prefix}.topicIds[${tIdx}] "${tid}" is not in taxonomy.topics`);
            } else if (seenTopics.has(tid)) {
              errors.push(`${prefix}.topicIds[${tIdx}] "${tid}" is duplicated`);
            } else {
              seenTopics.add(tid);
            }
          });
        }

        if (!isNonEmptyString(work.difficultyId) || !vocab.difficulties.has(work.difficultyId)) {
          errors.push(`${prefix}.difficultyId "${work.difficultyId}" is not in taxonomy.difficulties`);
        }
        if (!isNonEmptyString(work.lengthBandId) || !vocab.lengthBands.has(work.lengthBandId)) {
          errors.push(`${prefix}.lengthBandId "${work.lengthBandId}" is not in taxonomy.lengthBands`);
        }

        if (!Array.isArray(work.placeIds)) {
          errors.push(`${prefix}.placeIds must be an array`);
        } else {
          const seenPlaceRefs = new Set();
          work.placeIds.forEach((plId, plIdx) => {
            if (!isNonEmptyString(plId) || !placeIds.has(plId)) {
              errors.push(`${prefix}.placeIds[${plIdx}] "${plId}" references unknown place`);
            } else if (seenPlaceRefs.has(plId)) {
              errors.push(`${prefix}.placeIds[${plIdx}] "${plId}" is duplicated`);
            } else {
              seenPlaceRefs.add(plId);
            }
          });
        }

        if (!isNonEmptyString(work.yearLabel)) {
          errors.push(`${prefix}.yearLabel must be a non-empty string`);
        }
        if (!isFiniteNumber(work.yearApprox)) {
          errors.push(`${prefix}.yearApprox must be a finite number`);
        }
        if (!isFiniteNumber(work.charCount) || work.charCount <= 0) {
          errors.push(`${prefix}.charCount must be a positive number`);
        }
        if (typeof work.curriculumTag !== 'string') {
          errors.push(`${prefix}.curriculumTag must be a string`);
        }
        if (!isNonEmptyString(work.editorNote)) {
          errors.push(`${prefix}.editorNote must be a non-empty string`);
        }

        if (!Array.isArray(work.skeleton) || work.skeleton.length < MIN_SKELETON_ITEMS || work.skeleton.length > MAX_SKELETON_ITEMS) {
          errors.push(`${prefix}.skeleton must be an array of ${MIN_SKELETON_ITEMS} to ${MAX_SKELETON_ITEMS} non-empty strings`);
        } else {
          work.skeleton.forEach((step, sIdx) => {
            if (!isNonEmptyString(step)) {
              errors.push(`${prefix}.skeleton[${sIdx}] must be a non-empty string`);
            }
          });
        }

        const paragraphCount = Array.isArray(work.paragraphs) ? work.paragraphs.length : 0;
        if (!Array.isArray(work.paragraphs) || paragraphCount === 0) {
          errors.push(`${prefix}.paragraphs must be a non-empty array`);
        } else {
          work.paragraphs.forEach((para, pIdx) => {
            const paraPrefix = `${prefix}.paragraphs[${pIdx}]`;
            if (!isPlainObject(para)) {
              errors.push(`${paraPrefix} must be an object`);
              return;
            }
            if (!Array.isArray(para.segments) || para.segments.length === 0) {
              errors.push(`${paraPrefix}.segments must be a non-empty array`);
            } else {
              para.segments.forEach((seg, segIdx) => {
                const segPrefix = `${paraPrefix}.segments[${segIdx}]`;
                if (!isPlainObject(seg)) {
                  errors.push(`${segPrefix} must be an object`);
                  return;
                }
                if (seg.type !== 'text' && seg.type !== 'gloss') {
                  errors.push(`${segPrefix}.type "${seg.type}" must be "text" or "gloss"`);
                }
                if (!isNonEmptyString(seg.content)) {
                  errors.push(`${segPrefix}.content must be a non-empty string`);
                }
                if (seg.type === 'gloss' && !isNonEmptyString(seg.note)) {
                  errors.push(`${segPrefix}.note must be a non-empty string for gloss segments`);
                }
              });
            }
            if (!isNonEmptyString(para.translation)) {
              errors.push(`${paraPrefix}.translation must be a non-empty string`);
            }
          });
        }

        if (!Array.isArray(work.famousQuotes)) {
          errors.push(`${prefix}.famousQuotes must be an array`);
        } else {
          work.famousQuotes.forEach((quote, qIdx) => {
            const qPrefix = `${prefix}.famousQuotes[${qIdx}]`;
            if (!isPlainObject(quote)) {
              errors.push(`${qPrefix} must be an object`);
              return;
            }
            if (!isNonEmptyString(quote.text)) {
              errors.push(`${qPrefix}.text must be a non-empty string`);
            }
            if (!Number.isInteger(quote.paragraphIndex) || quote.paragraphIndex < 0 || quote.paragraphIndex >= paragraphCount) {
              errors.push(`${qPrefix}.paragraphIndex (${quote.paragraphIndex}) is out of bounds for paragraphs (length ${paragraphCount})`);
            }
          });
        }

        if (work.critique !== undefined) {
          const cPrefix = `${prefix}.critique`;
          if (!isPlainObject(work.critique)) {
            errors.push(`${cPrefix} must be a plain object`);
          } else {
            const critique = work.critique;
            if (critique.wuOriginal !== undefined && !isNonEmptyString(critique.wuOriginal)) {
              errors.push(`${cPrefix}.wuOriginal must be a non-empty string`);
            }
            if (critique.thesis !== undefined && !isNonEmptyString(critique.thesis)) {
              errors.push(`${cPrefix}.thesis must be a non-empty string`);
            }
            if (critique.moves !== undefined) {
              if (!Array.isArray(critique.moves) || critique.moves.length < 2 || critique.moves.length > 7) {
                errors.push(`${cPrefix}.moves must be an array of 2 to 7 objects`);
              } else {
                critique.moves.forEach((move, mIdx) => {
                  const mPrefix = `${cPrefix}.moves[${mIdx}]`;
                  if (!isPlainObject(move)) {
                    errors.push(`${mPrefix} must be an object`);
                    return;
                  }
                  if (
                    !Array.isArray(move.paragraphRange) ||
                    move.paragraphRange.length !== 2 ||
                    !Number.isInteger(move.paragraphRange[0]) ||
                    !Number.isInteger(move.paragraphRange[1]) ||
                    move.paragraphRange[0] < 0 ||
                    move.paragraphRange[0] > move.paragraphRange[1] ||
                    move.paragraphRange[1] >= paragraphCount
                  ) {
                    errors.push(
                      `${mPrefix}.paragraphRange (${JSON.stringify(move.paragraphRange)}) must be [startIdx, endIdx] within 0..${paragraphCount - 1}`
                    );
                  }
                  if (!isNonEmptyString(move.technique)) {
                    errors.push(`${mPrefix}.technique must be a non-empty string`);
                  } else {
                    const techLen = Array.from(move.technique.trim()).length;
                    if (techLen < 2 || techLen > 10) {
                      errors.push(`${mPrefix}.technique must be 2 to 10 characters (got ${techLen})`);
                    }
                  }
                  if (!isNonEmptyString(move.analysis)) {
                    errors.push(`${mPrefix}.analysis must be a non-empty string`);
                  }
                });
              }
            }
            if (critique.genreCraft !== undefined && !isNonEmptyString(critique.genreCraft)) {
              errors.push(`${cPrefix}.genreCraft must be a non-empty string`);
            }
            if (critique.classicalRefs !== undefined) {
              if (!Array.isArray(critique.classicalRefs) || critique.classicalRefs.length > 3) {
                errors.push(`${cPrefix}.classicalRefs must be an array of 0 to 3 objects`);
              } else {
                critique.classicalRefs.forEach((ref, rIdx) => {
                  const rPrefix = `${cPrefix}.classicalRefs[${rIdx}]`;
                  if (!isPlainObject(ref)) {
                    errors.push(`${rPrefix} must be an object`);
                    return;
                  }
                  if (!isNonEmptyString(ref.critic)) {
                    errors.push(`${rPrefix}.critic must be a non-empty string`);
                  }
                  if (!isNonEmptyString(ref.source)) {
                    errors.push(`${rPrefix}.source must be a non-empty string`);
                  }
                  if (!isNonEmptyString(ref.point)) {
                    errors.push(`${rPrefix}.point must be a non-empty string`);
                  }
                });
              }
            }
            if (critique.frontierLens !== undefined && !isNonEmptyString(critique.frontierLens)) {
              errors.push(`${cPrefix}.frontierLens must be a non-empty string`);
            }
            if (critique.furtherReading !== undefined && !isNonEmptyString(critique.furtherReading)) {
              errors.push(`${cPrefix}.furtherReading must be a non-empty string`);
            }
          }
        }
      });
    }

    if (Array.isArray(anthologies)) {
      const anthologyIds = new Set();
      anthologies.forEach((anth, idx) => {
        const prefix = `anthologies[${idx}]`;
        if (!isPlainObject(anth)) {
          errors.push(`${prefix} must be an object`);
          return;
        }
        if (!isNonEmptyString(anth.id)) {
          errors.push(`${prefix}.id must be a non-empty string`);
        } else if (anthologyIds.has(anth.id)) {
          errors.push(`${prefix}.id "${anth.id}" is duplicated`);
        } else {
          anthologyIds.add(anth.id);
        }
        if (!isNonEmptyString(anth.title)) {
          errors.push(`${prefix}.title must be a non-empty string`);
        }
        if (!Array.isArray(anth.volumes) || anth.volumes.length === 0) {
          errors.push(`${prefix}.volumes must be a non-empty array`);
        } else {
          const volIds = new Set();
          anth.volumes.forEach((vol, vIdx) => {
            const vPrefix = `${prefix}.volumes[${vIdx}]`;
            if (!isPlainObject(vol)) {
              errors.push(`${vPrefix} must be an object`);
              return;
            }
            if (!isNonEmptyString(vol.id)) {
              errors.push(`${vPrefix}.id must be a non-empty string`);
            } else if (volIds.has(vol.id)) {
              errors.push(`${vPrefix}.id "${vol.id}" is duplicated`);
            } else {
              volIds.add(vol.id);
            }
            if (!isNonEmptyString(vol.title)) {
              errors.push(`${vPrefix}.title must be a non-empty string`);
            }
            if (!Array.isArray(vol.workIds)) {
              errors.push(`${vPrefix}.workIds must be an array`);
            } else {
              vol.workIds.forEach((wid, wIdx) => {
                if (!isNonEmptyString(wid) || !workIds.has(wid)) {
                  errors.push(`${vPrefix}.workIds[${wIdx}] "${wid}" references unknown work`);
                }
              });
            }
          });
        }
      });
    }

    if (Array.isArray(editions)) {
      const editionIds = new Set();
      editions.forEach((ed, idx) => {
        const prefix = `editions[${idx}]`;
        if (!isPlainObject(ed)) {
          errors.push(`${prefix} must be an object`);
          return;
        }
        if (!isNonEmptyString(ed.id)) {
          errors.push(`${prefix}.id must be a non-empty string`);
        } else if (editionIds.has(ed.id)) {
          errors.push(`${prefix}.id "${ed.id}" is duplicated`);
        } else {
          editionIds.add(ed.id);
        }
        if (!isNonEmptyString(ed.title)) {
          errors.push(`${prefix}.title must be a non-empty string`);
        }
        if (!Array.isArray(ed.orderedWorkIds) || ed.orderedWorkIds.length === 0) {
          errors.push(`${prefix}.orderedWorkIds must be a non-empty array`);
        } else {
          const seenOrdered = new Set();
          ed.orderedWorkIds.forEach((wid, wIdx) => {
            if (!isNonEmptyString(wid) || !workIds.has(wid)) {
              errors.push(`${prefix}.orderedWorkIds[${wIdx}] "${wid}" references unknown work`);
            } else if (seenOrdered.has(wid)) {
              errors.push(`${prefix}.orderedWorkIds[${wIdx}] "${wid}" is duplicated`);
            } else {
              seenOrdered.add(wid);
            }
          });
        }
      });
    }

    const relationKindCounts = {};
    if (Array.isArray(relations)) {
      const seenEdges = new Set();
      relations.forEach((rel, idx) => {
        const prefix = `relations[${idx}]`;
        if (!isPlainObject(rel)) {
          errors.push(`${prefix} must be an object`);
          return;
        }
        if (!isNonEmptyString(rel.fromWorkId) || !workIds.has(rel.fromWorkId)) {
          errors.push(`${prefix}.fromWorkId "${rel.fromWorkId}" references unknown work`);
        }
        if (!isNonEmptyString(rel.toWorkId) || !workIds.has(rel.toWorkId)) {
          errors.push(`${prefix}.toWorkId "${rel.toWorkId}" references unknown work`);
        }
        if (isNonEmptyString(rel.fromWorkId) && rel.fromWorkId === rel.toWorkId) {
          errors.push(`${prefix} self-loop is forbidden ("${rel.fromWorkId}")`);
        }
        if (!isNonEmptyString(rel.kind) || !vocab.relationKinds.has(rel.kind)) {
          errors.push(`${prefix}.kind "${rel.kind}" is not in taxonomy.relationKinds`);
        } else {
          relationKindCounts[rel.kind] = (relationKindCounts[rel.kind] || 0) + 1;
        }
        if (!isNonEmptyString(rel.evidence)) {
          errors.push(`${prefix}.evidence must be a non-empty string`);
        } else if (rel.evidence.trim().length > MAX_EVIDENCE_LENGTH) {
          errors.push(`${prefix}.evidence exceeds ${MAX_EVIDENCE_LENGTH} characters (got ${rel.evidence.trim().length})`);
        }
        if (isNonEmptyString(rel.fromWorkId) && isNonEmptyString(rel.toWorkId) && isNonEmptyString(rel.kind)) {
          const edgeKey = `${rel.fromWorkId}\u0000${rel.toWorkId}\u0000${rel.kind}`;
          if (seenEdges.has(edgeKey)) {
            errors.push(`${prefix} duplicate edge (${rel.fromWorkId} -> ${rel.toWorkId}, ${rel.kind})`);
          } else {
            seenEdges.add(edgeKey);
          }
        }
      });
    }

    return {
      ok: errors.length === 0,
      errors,
      stats: {
        works: Array.isArray(works) ? works.length : 0,
        places: Array.isArray(places) ? places.length : 0,
        anthologies: Array.isArray(anthologies) ? anthologies.length : 0,
        editions: Array.isArray(editions) ? editions.length : 0,
        relations: Array.isArray(relations) ? relations.length : 0,
        relationKindCounts,
        dynastyCounts
      }
    };
  }

  function extractSearchableText(work) {
    const parts = [
      work.title || '',
      work.author || '',
      work.editorNote || '',
      work.curriculumTag || ''
    ];
    if (Array.isArray(work.skeleton)) {
      parts.push(...work.skeleton);
    }
    if (Array.isArray(work.famousQuotes)) {
      for (const q of work.famousQuotes) {
        if (q && q.text) parts.push(q.text);
      }
    }
    if (Array.isArray(work.paragraphs)) {
      for (const p of work.paragraphs) {
        if (p && Array.isArray(p.segments)) {
          parts.push(p.segments.map((s) => (s && s.content ? s.content : '')).join(''));
        }
        if (p && p.translation) {
          parts.push(p.translation);
        }
      }
    }
    if (isPlainObject(work.critique)) {
      const c = work.critique;
      if (typeof c.wuOriginal === 'string') parts.push(c.wuOriginal);
      if (typeof c.thesis === 'string') parts.push(c.thesis);
      if (typeof c.genreCraft === 'string') parts.push(c.genreCraft);
      if (typeof c.frontierLens === 'string') parts.push(c.frontierLens);
      if (typeof c.furtherReading === 'string') parts.push(c.furtherReading);
      if (Array.isArray(c.moves)) {
        for (const m of c.moves) {
          if (m && typeof m.technique === 'string') parts.push(m.technique);
          if (m && typeof m.analysis === 'string') parts.push(m.analysis);
        }
      }
      if (Array.isArray(c.classicalRefs)) {
        for (const r of c.classicalRefs) {
          if (r && typeof r.critic === 'string') parts.push(r.critic);
          if (r && typeof r.source === 'string') parts.push(r.source);
          if (r && typeof r.point === 'string') parts.push(r.point);
        }
      }
    }
    return parts.join('\n').toLowerCase();
  }

  function buildCorpusIndex(bundle) {
    const taxonomy = (bundle && bundle.taxonomy) || {};
    const places = Array.isArray(bundle && bundle.places) ? bundle.places : [];
    const works = Array.isArray(bundle && bundle.works) ? bundle.works : [];
    const editions = Array.isArray(bundle && bundle.editions) ? bundle.editions : [];
    const relations = Array.isArray(bundle && bundle.relations) ? bundle.relations : [];

    const worksByIdRaw = Object.create(null);
    const searchCache = new Map();
    for (const work of works) {
      if (work && work.id) {
        worksByIdRaw[work.id] = work;
        searchCache.set(work.id, extractSearchableText(work));
      }
    }

    const placesByIdRaw = Object.create(null);
    for (const place of places) {
      if (place && place.id) {
        placesByIdRaw[place.id] = place;
      }
    }

    const editionsByIdRaw = Object.create(null);
    for (const edition of editions) {
      if (edition && edition.id) {
        editionsByIdRaw[edition.id] = edition;
      }
    }

    const taxonomyMapsRaw = Object.create(null);
    for (const key of TAXONOMY_KEYS) {
      const mapObj = Object.create(null);
      const list = Array.isArray(taxonomy[key]) ? taxonomy[key] : [];
      for (const item of list) {
        if (item && item.id) {
          mapObj[item.id] = item;
        }
      }
      taxonomyMapsRaw[key] = Object.freeze(mapObj);
    }

    const adjacency = new Map();
    for (const rel of relations) {
      if (!rel || !rel.fromWorkId || !rel.toWorkId) continue;
      if (!adjacency.has(rel.fromWorkId)) adjacency.set(rel.fromWorkId, []);
      if (!adjacency.has(rel.toWorkId)) adjacency.set(rel.toWorkId, []);
      adjacency.get(rel.fromWorkId).push(rel.toWorkId);
      adjacency.get(rel.toWorkId).push(rel.fromWorkId);
    }

    const worksById = Object.freeze(worksByIdRaw);
    const placesById = Object.freeze(placesByIdRaw);
    const editionsById = Object.freeze(editionsByIdRaw);
    const taxonomyMaps = Object.freeze(taxonomyMapsRaw);

    function filterWorks(criteria) {
      const f = isPlainObject(criteria) ? criteria : {};
      let candidates = works;

      if (isNonEmptyString(f.editionId)) {
        const edition = editionsById[f.editionId];
        if (!edition || !Array.isArray(edition.orderedWorkIds)) {
          return [];
        }
        candidates = edition.orderedWorkIds
          .map((id) => worksById[id])
          .filter(Boolean);
      }

      const queryNeedle = isNonEmptyString(f.query) ? f.query.trim().toLowerCase() : '';
      const authorNeedle = isNonEmptyString(f.author) ? f.author.trim() : '';

      return candidates.filter((work) => {
        if (isNonEmptyString(f.dynastyId) && work.dynastyId !== f.dynastyId) return false;
        if (isNonEmptyString(f.genreId) && work.genreId !== f.genreId) return false;
        if (isNonEmptyString(f.purposeId) && (!Array.isArray(work.purposeIds) || !work.purposeIds.includes(f.purposeId))) return false;
        if (isNonEmptyString(f.topicId) && (!Array.isArray(work.topicIds) || !work.topicIds.includes(f.topicId))) return false;
        if (isNonEmptyString(f.placeId) && (!Array.isArray(work.placeIds) || !work.placeIds.includes(f.placeId))) return false;
        if (isNonEmptyString(f.difficultyId) && work.difficultyId !== f.difficultyId) return false;
        if (isNonEmptyString(f.lengthBandId) && work.lengthBandId !== f.lengthBandId) return false;
        if (authorNeedle && work.author !== authorNeedle) return false;
        if (queryNeedle) {
          const haystack = searchCache.get(work.id) || '';
          if (!haystack.includes(queryNeedle)) return false;
        }
        return true;
      });
    }

    function getEgoGraph(workId, options) {
      const opts = isPlainObject(options) ? options : {};
      const maxDepth = opts.depth === 2 ? 2 : 1;
      const maxNodes = Number.isInteger(opts.maxNodes) && opts.maxNodes > 0
        ? opts.maxNodes
        : DEFAULT_EGO_MAX_NODES;

      if (!isNonEmptyString(workId) || !worksById[workId]) {
        return { centerId: workId, nodes: [], edges: [] };
      }

      const visitedHop = new Map();
      visitedHop.set(workId, 0);
      const queue = [{ id: workId, hop: 0 }];

      while (queue.length > 0 && visitedHop.size < maxNodes) {
        const current = queue.shift();
        if (current.hop >= maxDepth) continue;
        const neighbors = adjacency.get(current.id) || [];
        for (const neighborId of neighbors) {
          if (visitedHop.size >= maxNodes) break;
          if (!visitedHop.has(neighborId) && worksById[neighborId]) {
            visitedHop.set(neighborId, current.hop + 1);
            queue.push({ id: neighborId, hop: current.hop + 1 });
          }
        }
      }

      const nodes = [];
      for (const [id, hop] of visitedHop.entries()) {
        nodes.push({ id, hop, work: worksById[id] });
      }

      const edges = relations.filter(
        (rel) => visitedHop.has(rel.fromWorkId) && visitedHop.has(rel.toWorkId)
      );

      return { centerId: workId, nodes, edges };
    }

    function getEditionGraph(editionId) {
      const edition = isNonEmptyString(editionId) ? editionsById[editionId] : null;
      if (!edition) {
        return { edition: null, nodes: [], edges: [] };
      }

      const memberIds = new Set();
      const nodes = [];
      edition.orderedWorkIds.forEach((id, idx) => {
        const work = worksById[id];
        if (work) {
          memberIds.add(id);
          nodes.push({ id, order: idx + 1, work });
        }
      });

      const edges = relations.filter(
        (rel) => memberIds.has(rel.fromWorkId) && memberIds.has(rel.toWorkId)
      );

      return { edition, nodes, edges };
    }

    function getPlaceWithWorks(placeId) {
      const place = isNonEmptyString(placeId) ? placesById[placeId] : null;
      if (!place) {
        return { place: null, works: [] };
      }

      const relatedWorks = works
        .filter((work) => Array.isArray(work.placeIds) && work.placeIds.includes(placeId))
        .slice()
        .sort((a, b) => {
          if (a.yearApprox !== b.yearApprox) {
            return a.yearApprox - b.yearApprox;
          }
          return String(a.id).localeCompare(String(b.id));
        });

      return { place, works: relatedWorks };
    }

    function hydrateWorks(fullWorks) {
      if (!Array.isArray(fullWorks)) return 0;
      let updated = 0;
      for (const full of fullWorks) {
        if (!isPlainObject(full) || !isNonEmptyString(full.id)) continue;
        const target = worksByIdRaw[full.id];
        if (!target) continue;
        if (typeof full.editorNote === 'string') target.editorNote = full.editorNote;
        if (Array.isArray(full.skeleton)) target.skeleton = full.skeleton;
        if (Array.isArray(full.paragraphs)) target.paragraphs = full.paragraphs;
        if (Array.isArray(full.famousQuotes)) target.famousQuotes = full.famousQuotes;
        if (isPlainObject(full.critique)) target.critique = full.critique;
        searchCache.set(full.id, extractSearchableText(target));
        updated += 1;
      }
      return updated;
    }

    return Object.freeze({
      worksById,
      placesById,
      editionsById,
      taxonomyMaps,
      filterWorks,
      getEgoGraph,
      getEditionGraph,
      getPlaceWithWorks,
      hydrateWorks
    });
  }

  return Object.freeze({
    TAXONOMY_KEYS: Object.freeze(TAXONOMY_KEYS.slice()),
    MAX_EVIDENCE_LENGTH,
    validateTaxonomy,
    validateCorpus,
    buildCorpusIndex,
    escapeHtml
  });
});
