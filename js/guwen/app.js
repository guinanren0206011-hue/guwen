(function () {
  'use strict';

  const Schema = window.GuwenSchema;
  const Graph = window.GuwenGraph;
  const esc = Schema ? Schema.escapeHtml : function (s) { return String(s || ''); };

  const BOOT_BUNDLE_PATH = 'data/boot_bundle.json';

  const DEFAULT_DATA_PATHS = {
    taxonomy: 'data/taxonomy.json',
    anthologies: 'data/anthologies.json',
    editions: 'data/editions.json',
    places: 'data/places_sample.json',
    works: 'data/works_sample.json',
    relations: 'data/relations_sample.json'
  };

  const DEFAULT_VIEW = 'read';
  const DEFAULT_WORK_ID = 'w_yueyanglouji';
  const DEFAULT_EDITION_ID = 'ed_qianke';

  const CN_NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];

  const state = {
    bundle: null,
    index: null,
    stats: null,
    anthologyByWorkId: Object.create(null),
    volumeWorkIdsById: Object.create(null),
    workVolumeMap: new Map(),
    editionsByWorkId: Object.create(null),

    hydratedWorkIds: new Set(),
    loadedVolumes: new Set(),
    inFlightVolumes: new Map(),
    fullSearchHydrated: false,
    fullSearchPromise: null,

    view: DEFAULT_VIEW,
    activeWorkId: DEFAULT_WORK_ID,
    atlasEditionId: DEFAULT_EDITION_ID,
    pinnedEdgeKey: null,

    filters: {
      editionId: '',
      volumeId: '',
      dynastyId: '',
      genreId: '',
      purposeId: '',
      topicId: '',
      placeId: '',
      lengthBandId: '',
      query: ''
    },

    showTranslation: false,
    showEditorialRead: false,
    showSkeletonAtlas: false,
    showQuotesAtlas: false,

    studioTab: 'graph',
    egoDepth: 1,
    placeBrowseAllRead: false,
    focusedPlaceIdRead: null,
    mobileDrawerOpen: false,

    activeRelationKinds: new Set(),
    atlasFocusActiveOnly: false,
    atlasSheetExpanded: false,
    modalPlaceId: null,
    openGloss: null
  };

  let highlightTimer = null;

  function resolveAssetUrl(logicalPath, fallbackKey) {
    const manifest = window.__GUWEN_ASSET_MANIFEST__;
    if (manifest && typeof manifest === 'object') {
      const entry = typeof manifest[logicalPath] === 'string'
        ? manifest[logicalPath]
        : (fallbackKey && typeof manifest[fallbackKey] === 'string' ? manifest[fallbackKey] : null);
      if (entry) {
        return /^[a-f0-9]{6,16}$/i.test(entry) ? `${logicalPath}?v=${entry}` : entry;
      }
    }
    return logicalPath;
  }

  function isWorkHydrated(work) {
    return Boolean(work && Array.isArray(work.paragraphs) && work.paragraphs.length > 0);
  }

  function ensureFullCorpusHydrated() {
    if (state.fullSearchHydrated) return Promise.resolve(true);
    if (state.fullSearchPromise) return state.fullSearchPromise;

    state.fullSearchPromise = fetchJson(resolveAssetUrl(DEFAULT_DATA_PATHS.works, 'works'))
      .then((allWorks) => {
        if (Array.isArray(allWorks) && state.index) {
          state.index.hydrateWorks(allWorks);
          for (const w of allWorks) {
            if (w && w.id && isWorkHydrated(state.index.worksById[w.id])) {
              state.hydratedWorkIds.add(w.id);
            }
          }
          state.fullSearchHydrated = true;
          renderApp({ preserveReadingScroll: true, preserveSearchFocus: true });
          return true;
        }
        return false;
      })
      .catch(() => false)
      .finally(() => {
        state.fullSearchPromise = null;
      });

    return state.fullSearchPromise;
  }

  function ensureWorkHydrated(workId) {
    if (!workId || !state.index) return Promise.resolve(false);
    const work = state.index.worksById[workId];
    if (!work) return Promise.resolve(false);
    if (isWorkHydrated(work)) {
      state.hydratedWorkIds.add(workId);
      return Promise.resolve(true);
    }

    const volInfo = state.workVolumeMap.get(workId);
    if (!volInfo || !volInfo.volumeId) {
      return ensureFullCorpusHydrated();
    }

    const volId = volInfo.volumeId;
    if (state.loadedVolumes.has(volId)) {
      return ensureFullCorpusHydrated();
    }

    if (state.inFlightVolumes.has(volId)) {
      return state.inFlightVolumes.get(volId);
    }

    const logicalPath = `data/volumes/${volId}.json`;
    const req = fetchJson(resolveAssetUrl(logicalPath, volId))
      .then((volWorks) => {
        if (Array.isArray(volWorks) && state.index) {
          state.index.hydrateWorks(volWorks);
          for (const w of volWorks) {
            if (w && w.id && isWorkHydrated(state.index.worksById[w.id])) {
              state.hydratedWorkIds.add(w.id);
            }
          }
          state.loadedVolumes.add(volId);
          const active = state.index.worksById[state.activeWorkId];
          const activeVol = state.workVolumeMap.get(state.activeWorkId);
          if (
            (active && isWorkHydrated(active) && activeVol && activeVol.volumeId === volId) ||
            state.activeWorkId === workId
          ) {
            renderApp({ preserveReadingScroll: true, preserveSearchFocus: true });
          }
          return true;
        }
        return false;
      })
      .catch(() => ensureFullCorpusHydrated())
      .finally(() => {
        state.inFlightVolumes.delete(volId);
      });

    state.inFlightVolumes.set(volId, req);
    return req;
  }

  function hasActiveFilters(includeEdition) {
    const f = state.filters;
    return Boolean(
      (includeEdition && f.editionId) ||
      f.volumeId ||
      f.dynastyId ||
      f.genreId ||
      f.purposeId ||
      f.topicId ||
      f.placeId ||
      f.lengthBandId ||
      (f.query && f.query.trim())
    );
  }

  function resetAllFilters() {
    state.filters.editionId = '';
    state.filters.volumeId = '';
    state.filters.dynastyId = '';
    state.filters.genreId = '';
    state.filters.purposeId = '';
    state.filters.topicId = '';
    state.filters.placeId = '';
    state.filters.lengthBandId = '';
    state.filters.query = '';
  }

  function getFilteredWorks(overrideEditionId) {
    const criteria = Object.assign({}, state.filters);
    if (overrideEditionId !== undefined) {
      criteria.editionId = overrideEditionId;
    }
    let works = state.index.filterWorks(criteria);
    if (state.filters.volumeId) {
      const volSet = state.volumeWorkIdsById[state.filters.volumeId];
      works = volSet ? works.filter((w) => volSet.has(w.id)) : [];
    }
    return works;
  }

  function getVolumeFilterOptions() {
    const primaryAnth =
      state.bundle && Array.isArray(state.bundle.anthologies) && state.bundle.anthologies.length > 0
        ? state.bundle.anthologies[0]
        : null;
    if (!primaryAnth || !Array.isArray(primaryAnth.volumes)) {
      return [];
    }
    const opts = [];
    for (const vol of primaryAnth.volumes) {
      if (!vol || !vol.id || !Array.isArray(vol.workIds)) continue;
      let count = 0;
      for (const wid of vol.workIds) {
        if (state.index.worksById[wid]) count += 1;
      }
      if (count > 0) {
        opts.push({
          id: vol.id,
          label: `${vol.title} (${count})`
        });
      }
    }
    return opts;
  }

  function getPlaceShortName(place) {
    if (!place) return '';
    if (place.shortName) return place.shortName;
    if (place.id === 'place_yueyanglou') return '岳阳楼';
    if (place.id === 'place_zuiwengting') return '醉翁亭';
    if (place.id === 'place_chibi') return '黄州赤壁';
    if (place.id === 'place_yongzhou') return '永州西山';
    if (place.id === 'place_lanting') return '绍兴兰亭';
    if (place.id === 'place_tengwangge') return '滕王阁';
    if (place.id === 'place_taohuayuan') return '桃花源';
    return place.name.length <= 5 ? place.name : place.name.slice(0, 4);
  }

  function buildAuxiliaryLookups(bundle) {
    const anthMap = Object.create(null);
    for (const anth of bundle.anthologies) {
      for (const vol of anth.volumes) {
        for (const wid of vol.workIds) {
          anthMap[wid] = {
            anthologyTitle: anth.title,
            anthologySubtitle: anth.subtitle || '',
            volumeId: vol.id,
            volumeTitle: vol.title,
            siblingWorkIds: vol.workIds.slice()
          };
        }
      }
    }
    state.anthologyByWorkId = anthMap;

    const volWorkMap = Object.create(null);
    const workVolMap = new Map();
    const primaryAnth = Array.isArray(bundle.anthologies) && bundle.anthologies.length > 0
      ? bundle.anthologies[0]
      : null;
    if (primaryAnth && Array.isArray(primaryAnth.volumes)) {
      for (const vol of primaryAnth.volumes) {
        if (vol && vol.id && Array.isArray(vol.workIds)) {
          volWorkMap[vol.id] = new Set(vol.workIds);
          for (const wid of vol.workIds) {
            workVolMap.set(wid, {
              volumeId: vol.id,
              volumeTitle: vol.title || ''
            });
          }
        }
      }
    }
    state.volumeWorkIdsById = volWorkMap;
    state.workVolumeMap = workVolMap;

    const edMap = Object.create(null);
    for (const ed of bundle.editions) {
      for (const wid of ed.orderedWorkIds) {
        if (!edMap[wid]) edMap[wid] = [];
        edMap[wid].push(ed);
      }
    }
    state.editionsByWorkId = edMap;
  }

  function readInitialUrlParams() {
    let params;
    try {
      params = new URLSearchParams(window.location.search);
    } catch (_err) {
      return;
    }

    const viewParam = params.get('view');
    if (viewParam === 'read' || viewParam === 'atlas') {
      state.view = viewParam;
    } else {
      state.view = DEFAULT_VIEW;
    }

    const workParam = params.get('work');
    if (workParam && state.index.worksById[workParam]) {
      state.activeWorkId = workParam;
    } else if (state.index.worksById[DEFAULT_WORK_ID]) {
      state.activeWorkId = DEFAULT_WORK_ID;
    } else if (state.bundle.works.length > 0) {
      state.activeWorkId = state.bundle.works[0].id;
    }

    const edParam = params.get('edition');
    if (edParam === 'all') {
      state.atlasEditionId = '';
    } else if (edParam && state.index.editionsById[edParam]) {
      state.atlasEditionId = edParam;
    } else if (state.index.editionsById[DEFAULT_EDITION_ID]) {
      state.atlasEditionId = DEFAULT_EDITION_ID;
    } else {
      state.atlasEditionId = '';
    }
  }

  function syncUrlState() {
    if (!window.history || typeof window.history.replaceState !== 'function') {
      return;
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('view', state.view);
      url.searchParams.set('work', state.activeWorkId);
      url.searchParams.set('edition', state.atlasEditionId || 'all');
      const next = `${url.pathname}?${url.searchParams.toString()}${url.hash}`;
      window.history.replaceState(null, '', next);
    } catch (_err) {
      // Ignore history errors on restricted origins
    }
  }

  function ensureActiveWorkValid() {
    if (state.index.worksById[state.activeWorkId]) {
      return;
    }
    if (state.bundle.works.length > 0) {
      state.activeWorkId = state.bundle.works[0].id;
    }
  }

  function findEdgeByKey(edges, key) {
    if (!key || !Array.isArray(edges)) return null;
    for (const rel of edges) {
      if (Graph.edgeKey(rel) === key) return rel;
    }
    return null;
  }

  function ensureEditionContainsWork(workId) {
    if (!state.atlasEditionId) return;
    const currentEd = state.index.editionsById[state.atlasEditionId];
    if (currentEd && currentEd.orderedWorkIds.includes(workId)) {
      return;
    }
    const containing = state.editionsByWorkId[workId];
    if (containing && containing.length > 0) {
      state.atlasEditionId = containing[0].id;
    } else {
      state.atlasEditionId = '';
    }
  }

  function renderHeader() {
    const s = state.stats;
    return (
      `<header class="editorial-header">` +
      `<div class="header-brand">` +
      `<span class="brand-seal">古文</span>` +
      `<span class="brand-title">古文观止 · 文脉精读</span>` +
      `</div>` +
      `<nav class="view-switcher" aria-label="主视图切换">` +
      `<button type="button" class="view-switch-btn${state.view === 'read' ? ' is-active' : ''}" data-action="switch-view" data-view="read">` +
      `<span class="view-dot"></span>` +
      `<span>善本精读</span>` +
      `<span class="view-kbd">Alt+1</span>` +
      `</button>` +
      `<button type="button" class="view-switch-btn${state.view === 'atlas' ? ' is-active' : ''}" data-action="switch-view" data-view="atlas">` +
      `<span class="view-dot"></span>` +
      `<span>文脉导览</span>` +
      `<span class="view-kbd">Alt+2</span>` +
      `</button>` +
      `</nav>` +
      `<div class="header-corpus-meta" aria-label="语料统计">` +
      `<span>${esc(s.works)} 篇</span>` +
      `<span class="meta-sep">·</span>` +
      `<span>${esc(s.relations)} 条互文</span>` +
      `<span class="meta-sep">·</span>` +
      `<span>${esc(s.places)} 处风物</span>` +
      `</div>` +
      `</header>`
    );
  }

  function renderSelectOptions(items, selectedId, placeholder) {
    let html = `<option value="">${esc(placeholder)}</option>`;
    for (const item of items) {
      const sel = item.id === selectedId ? ' selected' : '';
      html += `<option value="${esc(item.id)}"${sel}>${esc(item.label || item.title || item.name)}</option>`;
    }
    return html;
  }

  function renderReadingProse(work, scopeKey) {
    if (!isWorkHydrated(work)) {
      ensureWorkHydrated(work.id);
      return `<div class="prose-loading">正在展卷《${esc(work.title)}》正文与注译…</div>`;
    }
    return work.paragraphs
      .map((para, pIdx) => {
        const segHtml = para.segments
          .map((seg, sIdx) => {
            if (seg.type === 'gloss') {
              const glossId = `${scopeKey}:${work.id}:${pIdx}:${sIdx}`;
              const isOpen = state.openGloss && state.openGloss.id === glossId;
              return (
                `<button type="button" class="gloss-term${isOpen ? ' is-open' : ''}" ` +
                `data-action="toggle-gloss" data-gloss-id="${esc(glossId)}" ` +
                `data-gloss-word="${esc(seg.content)}" data-gloss-note="${esc(seg.note)}">` +
                `${esc(seg.content)}` +
                `</button>`
              );
            }
            return esc(seg.content);
          })
          .join('');

        const transHtml = state.showTranslation
          ? `<p class="prose-translation"><span class="translation-tag">今译</span>${esc(para.translation)}</p>`
          : '';

        return (
          `<div class="prose-para-block" data-para-index="${pIdx}">` +
          `<p class="prose-original">${segHtml}</p>` +
          transHtml +
          `</div>`
        );
      })
      .join('');
  }

  function renderWorkHeader(work, placeActionName, includeOpenInAtlas) {
    const tax = state.index.taxonomyMaps;
    const dynasty = tax.dynasties[work.dynastyId];
    const genre = tax.genres[work.genreId];
    const difficulty = tax.difficulties[work.difficultyId];
    const anth = state.anthologyByWorkId[work.id];

    const sealHtml = anth
      ? `<span class="volume-seal">${esc(anth.anthologyTitle)} · ${esc(anth.volumeTitle)}</span>`
      : '';

    const currHtml = work.curriculumTag
      ? `<span class="curriculum-tag">${esc(work.curriculumTag)}</span>`
      : '';

    const placePills = (work.placeIds || [])
      .map((pid) => state.index.placesById[pid])
      .filter(Boolean)
      .map(
        (pl) =>
          `<button type="button" class="place-pill-btn" data-action="${esc(placeActionName)}" data-place-id="${esc(pl.id)}">` +
          `<svg class="place-pill-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">` +
          `<path d="M8 14s4.5-4.1 4.5-7.8A4.5 4.5 0 0 0 3.5 6.2C3.5 9.9 8 14 8 14z"/>` +
          `<circle cx="8" cy="6.2" r="1.5"/>` +
          `</svg>` +
          `<span>${esc(pl.name)}</span>` +
          `</button>`
      )
      .join('');

    const atlasJumpBtn = includeOpenInAtlas
      ? `<button type="button" class="toggle-chip is-action-accent" data-action="open-in-atlas">在文脉导览中查看</button>`
      : '';

    const actionsRow =
      placePills || atlasJumpBtn
        ? `<div class="work-places-row">${placePills}${atlasJumpBtn}</div>`
        : '';

    const dynastyLabel = dynasty ? dynasty.label : work.dynastyId;
    const yearText = work.yearLabel || '';
    const eraLabel =
      dynastyLabel && yearText
        ? yearText.startsWith(dynastyLabel)
          ? yearText
          : `${dynastyLabel} · ${yearText}`
        : dynastyLabel || yearText;

    return (
      `<header class="work-header">` +
      `<div class="work-header-top">${sealHtml}${currHtml}</div>` +
      `<h1 class="work-title">${esc(work.title)}</h1>` +
      `<div class="work-meta-line">` +
      `<span class="work-author">${esc(work.author)}</span>` +
      (eraLabel ? `<span class="work-meta-item">${esc(eraLabel)}</span>` : '') +
      `<span class="work-meta-item">${esc(work.charCount)} 字</span>` +
      (genre ? `<span class="work-meta-item">${esc(genre.label)}</span>` : '') +
      (difficulty ? `<span class="work-meta-item">${esc(difficulty.label)}</span>` : '') +
      (work.eventLabel ? `<span class="work-meta-item is-event">史事：${esc(work.eventLabel)}</span>` : '') +
      `</div>` +
      actionsRow +
      `</header>`
    );
  }

  function renderPlaceCard(place, isHighlighted) {
    const mediaKind = state.index.taxonomyMaps.placeMediaKinds[place.media.kind];
    const placeData = state.index.getPlaceWithWorks(place.id);
    const imgSrc = resolveAssetUrl(place.media.path);

    const workBtns = placeData.works
      .map((w) => {
        const isCurrent = w.id === state.activeWorkId;
        const dyn = state.index.taxonomyMaps.dynasties[w.dynastyId];
        return (
          `<button type="button" class="place-work-btn${isCurrent ? ' is-current' : ''}" data-action="select-work" data-work-id="${esc(w.id)}">` +
          `${esc(dyn ? dyn.label : '')} · ${esc(w.title)}` +
          `</button>`
        );
      })
      .join('');

    return (
      `<article class="place-card${isHighlighted ? ' is-highlighted' : ''}" data-place-card="${esc(place.id)}">` +
      `<div class="place-media-frame">` +
      `<img src="${esc(imgSrc)}" alt="${esc(place.media.caption)}" loading="lazy" decoding="async">` +
      `<span class="place-kind-pill">${esc(mediaKind ? mediaKind.label : place.media.kind)}</span>` +
      `</div>` +
      `<div class="place-card-body">` +
      `<h3 class="place-card-title">${esc(place.name)}</h3>` +
      `<div class="place-modern-line">${esc(place.region || '')}${place.modernName ? ` · ${esc(place.modernName)}` : ''}</div>` +
      `<p class="place-caption">${esc(place.media.caption)}</p>` +
      (place.summary ? `<p class="place-summary">${esc(place.summary)}</p>` : '') +
      `<div class="place-works-list">${workBtns}</div>` +
      `<div class="place-provenance">图源：${esc(place.media.author)} · 许可：${esc(place.media.license)}</div>` +
      `</div>` +
      `</article>`
    );
  }

  function formatParaRangeLabel(range) {
    if (!Array.isArray(range) || range.length !== 2) return '';
    const start = Number(range[0]);
    const end = Number(range[1]);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) return '';
    if (start === end) return `第${start + 1}段`;
    return `第${start + 1}至${end + 1}段`;
  }

  function renderCritiquePanel(work, options) {
    const compact = Boolean(options && options.compact);
    const hydrated = isWorkHydrated(work) && (Array.isArray(work.skeleton) || (work.critique && typeof work.critique === 'object'));
    if (!hydrated) {
      ensureWorkHydrated(work.id);
      return (
        `<div class="critique-panel${compact ? ' is-compact' : ''}">` +
        `<div class="info-card-block">` +
        `<h3 class="info-card-heading">章法评点</h3>` +
        `<div class="prose-loading">正在展卷《${esc(work.title)}》章法与评点…</div>` +
        `</div>` +
        `</div>`
      );
    }

    const critique = work.critique && typeof work.critique === 'object' && !Array.isArray(work.critique)
      ? work.critique
      : null;
    const hasDeepCritique = Boolean(
      critique &&
      typeof critique.thesis === 'string' &&
      critique.thesis.trim() &&
      Array.isArray(critique.moves) &&
      critique.moves.length > 0
    );

    const wuBlockHtml =
      critique && typeof critique.wuOriginal === 'string' && critique.wuOriginal.trim()
        ? `<blockquote class="critique-wu-box">` +
          `<div class="critique-wu-source">清·吴楚材、吴调侯原评</div>` +
          `<p class="critique-wu-text">${esc(critique.wuOriginal)}</p>` +
          `</blockquote>`
        : '';

    const editorNoteCardHtml = work.editorNote
      ? `<div class="critique-card critique-editor-card">` +
        `<div class="critique-kicker">编者按</div>` +
        `<p class="editor-note-text is-flush">${esc(work.editorNote)}</p>` +
        `</div>`
      : '';

    if (!hasDeepCritique) {
      const legacySkeletonHtml = Array.isArray(work.skeleton) && work.skeleton.length > 0
        ? `<div class="info-card-block">` +
          `<h3 class="info-card-heading">章法脉络（${esc(work.skeleton.length)} 层推进）</h3>` +
          `<ol class="skeleton-list">` +
          work.skeleton
            .map(
              (step, idx) =>
                `<li class="skeleton-step">` +
                `<span class="skeleton-num">${esc(CN_NUMERALS[idx] || String(idx + 1))}</span>` +
                `<span class="skeleton-text">${esc(step)}</span>` +
                `</li>`
            )
            .join('') +
          `</ol>` +
          `</div>`
        : '';

      const legacyWuCardHtml = wuBlockHtml
        ? `<div class="critique-card critique-refs-box">` +
          `<div class="critique-kicker">历代评点</div>` +
          wuBlockHtml +
          `</div>`
        : '';

      return (
        `<div class="critique-panel${compact ? ' is-compact' : ''}">` +
        legacySkeletonHtml +
        legacyWuCardHtml +
        editorNoteCardHtml +
        `</div>`
      );
    }

    const thesisCardHtml =
      `<div class="critique-card critique-thesis-box">` +
      `<div class="critique-kicker">立意主脑与文眼</div>` +
      `<p class="critique-thesis-text">${esc(critique.thesis)}</p>` +
      `</div>`;

    const movesHtml = critique.moves
      .map((move, idx) => {
        const range = Array.isArray(move.paragraphRange) ? move.paragraphRange : [0, 0];
        const startIdx = Number.isInteger(range[0]) ? range[0] : 0;
        const endIdx = Number.isInteger(range[1]) ? range[1] : startIdx;
        const rangeLabel = formatParaRangeLabel([startIdx, endIdx]);
        return (
          `<button type="button" class="critique-move-btn" data-action="jump-para-range" data-para-start="${esc(startIdx)}" data-para-end="${esc(endIdx)}">` +
          `<div class="critique-move-head">` +
          `<span class="critique-stage-num">${esc(CN_NUMERALS[idx] || String(idx + 1))}</span>` +
          `<span class="critique-tech-tag">${esc(move.technique)}</span>` +
          (rangeLabel ? `<span class="critique-range-badge">${esc(rangeLabel)}</span>` : '') +
          `</div>` +
          `<p class="critique-move-analysis">${esc(move.analysis)}</p>` +
          `</button>`
        );
      })
      .join('');

    const movesCardHtml =
      `<div class="critique-card critique-moves-card">` +
      `<div class="critique-kicker">` +
      `<span>章法机枢</span>` +
      `<span class="critique-kicker-hint">点击定位正文段落</span>` +
      `</div>` +
      `<div class="critique-moves-list">${movesHtml}</div>` +
      `</div>`;

    const craftCardHtml =
      typeof critique.genreCraft === 'string' && critique.genreCraft.trim()
        ? `<div class="critique-card">` +
          `<div class="critique-kicker">文体与声气</div>` +
          `<p class="critique-craft-text">${esc(critique.genreCraft)}</p>` +
          `</div>`
        : '';

    const classicalRefs = Array.isArray(critique.classicalRefs)
      ? critique.classicalRefs.filter((r) => r && r.critic && r.source && r.point)
      : [];
    const classicalListHtml =
      classicalRefs.length > 0
        ? `<div class="critique-classical-list">` +
          classicalRefs
            .map(
              (ref) =>
                `<div class="critique-classical-item">` +
                `<div class="critique-ref-badge">${esc(ref.critic)} · ${esc(ref.source)}</div>` +
                `<p class="critique-ref-point">${esc(ref.point)}</p>` +
                `</div>`
            )
            .join('') +
          `</div>`
        : '';

    const refsCardHtml =
      wuBlockHtml || classicalListHtml
        ? `<div class="critique-card critique-refs-box">` +
          `<div class="critique-kicker">历代评点</div>` +
          wuBlockHtml +
          classicalListHtml +
          `</div>`
        : '';

    const hasFrontier = typeof critique.frontierLens === 'string' && critique.frontierLens.trim();
    const hasReading = typeof critique.furtherReading === 'string' && critique.furtherReading.trim();
    const frontierCardHtml =
      hasFrontier || hasReading
        ? `<div class="critique-card critique-frontier-box">` +
          `<div class="critique-kicker">深读切口与延伸书目</div>` +
          (hasFrontier ? `<p class="critique-frontier-text">${esc(critique.frontierLens)}</p>` : '') +
          (hasReading
            ? `<div class="critique-reading-row">` +
              `<span class="critique-reading-label">延伸书目</span>` +
              `<span class="critique-reading-text">${esc(critique.furtherReading)}</span>` +
              `</div>`
            : '') +
          `</div>`
        : '';

    return (
      `<div class="critique-panel${compact ? ' is-compact' : ''}">` +
      thesisCardHtml +
      movesCardHtml +
      craftCardHtml +
      refsCardHtml +
      frontierCardHtml +
      editorNoteCardHtml +
      `</div>`
    );
  }

  function renderReadStudioPanel(work) {
    if (state.studioTab === 'graph') {
      const ego = state.index.getEgoGraph(work.id, { depth: state.egoDepth });
      const resolvedKey = Graph.resolvePinnedEdge(ego.edges, work.id, state.pinnedEdgeKey);
      state.pinnedEdgeKey = resolvedKey;
      const pinnedEdge = findEdgeByKey(ego.edges, resolvedKey);

      const layout = Graph.buildEgoLayout(
        ego,
        state.index.taxonomyMaps,
        state.egoDepth === 2 ? { width: 420, height: 350 } : { width: 340, height: 290 }
      );
      const egoSvg = Graph.renderGraphSvg(layout, {
        activeWorkId: work.id,
        pinnedEdgeKey: resolvedKey,
        taxonomyMaps: state.index.taxonomyMaps,
        markerPrefix: 'ego',
        ariaLabel: `《${work.title}》局部互文关系导图`
      });

      const presentKindIds = new Set(ego.edges.map((e) => e.kind));
      const legendItems = state.bundle.taxonomy.relationKinds
        .filter((k) => presentKindIds.has(k.id))
        .map(
          (k) =>
            `<span class="legend-item-static"><span class="rel-swatch" data-rel-kind="${esc(k.id)}"></span>${esc(k.label)}</span>`
        )
        .join('');

      let inspectorHtml =
        `<div class="evidence-box" data-role="evidence-inspector"><p class="evidence-desc">当前视角下暂无可显示的互文边。</p></div>`;
      if (pinnedEdge) {
        const fromW = state.index.worksById[pinnedEdge.fromWorkId];
        const toW = state.index.worksById[pinnedEdge.toWorkId];
        const kindObj = state.index.taxonomyMaps.relationKinds[pinnedEdge.kind];
        inspectorHtml =
          `<div class="evidence-box" data-role="evidence-inspector">` +
          `<div class="evidence-box-head">` +
          `<span class="rel-badge" data-rel-kind="${esc(pinnedEdge.kind)}">${esc(kindObj ? kindObj.label : pinnedEdge.kind)}</span>` +
          `<span class="evidence-hint">点选连线或下方关联项切换实证</span>` +
          `</div>` +
          `<div class="evidence-endpoints">` +
          `<button type="button" class="endpoint-link" data-action="select-work" data-work-id="${esc(fromW.id)}">《${esc(fromW.title)}》</button>` +
          `<span>→</span>` +
          `<button type="button" class="endpoint-link" data-action="select-work" data-work-id="${esc(toW.id)}">《${esc(toW.title)}》</button>` +
          `</div>` +
          `<p class="evidence-sentence">${esc(pinnedEdge.evidence)}</p>` +
          `<p class="evidence-desc">${esc(kindObj ? kindObj.description : '')}</p>` +
          `</div>`;
      }

      const directEdges = ego.edges.filter(
        (e) => e.fromWorkId === work.id || e.toWorkId === work.id
      );
      const quickListHtml = directEdges
        .map((rel) => {
          const k = Graph.edgeKey(rel);
          const isSel = resolvedKey === k;
          const kindObj = state.index.taxonomyMaps.relationKinds[rel.kind];
          const isOut = rel.fromWorkId === work.id;
          const targetW = state.index.worksById[isOut ? rel.toWorkId : rel.fromWorkId];
          const arrowDir = isOut ? '→' : '←';
          return (
            `<button type="button" class="edge-quick-item${isSel ? ' is-selected' : ''}" data-action="select-edge" data-edge-key="${esc(k)}">` +
            `<div class="edge-quick-top">` +
            `<span class="edge-quick-title">${arrowDir} 《${esc(targetW.title)}》</span>` +
            `<span class="edge-kind-chip">` +
            `<span class="rel-dot" data-rel-kind="${esc(rel.kind)}"></span>` +
            `<span class="rel-kind-text" data-rel-kind="${esc(rel.kind)}">${esc(kindObj ? kindObj.label : rel.kind)}</span>` +
            `</span>` +
            `</div>` +
            `<div class="edge-quick-ev">${esc(rel.evidence)}</div>` +
            `</button>`
          );
        })
        .join('');

      return (
        `<div class="studio-panel scroll-pane">` +
        `<div class="panel-subbar">` +
        `<span class="panel-summary-text">${esc(ego.nodes.length)} 篇 · ${esc(ego.edges.length)} 条互文</span>` +
        `<div class="segmented-mini">` +
        `<button type="button" class="${state.egoDepth === 1 ? 'is-active' : ''}" data-action="set-ego-depth" data-depth="1">1 跳</button>` +
        `<button type="button" class="${state.egoDepth === 2 ? 'is-active' : ''}" data-action="set-ego-depth" data-depth="2">2 跳</button>` +
        `</div>` +
        `</div>` +
        `<div class="ego-svg-box">${egoSvg}</div>` +
        `<div class="legend-mini-row">${legendItems}</div>` +
        inspectorHtml +
        `<div class="edge-quick-list">${quickListHtml}</div>` +
        `</div>`
      );
    }

    if (state.studioTab === 'places') {
      const linkedPlaces = (work.placeIds || [])
        .map((pid) => state.index.placesById[pid])
        .filter(Boolean);
      const showAll = state.placeBrowseAllRead || linkedPlaces.length === 0;
      const list = showAll ? state.bundle.places : linkedPlaces;

      const emptyNote =
        linkedPlaces.length === 0
          ? `<div class="place-empty-note">《${esc(work.title)}》未系特定山川地标，以下呈现本语料全部 ${esc(state.bundle.places.length)} 处风物图志，可点选关联篇目跳转。</div>`
          : '';

      const cardsHtml = list
        .map((pl) => {
          const isHl =
            state.focusedPlaceIdRead === pl.id ||
            (work.placeIds || []).includes(pl.id);
          return renderPlaceCard(pl, isHl);
        })
        .join('');

      return (
        `<div class="studio-panel scroll-pane">` +
        `<div class="panel-subbar">` +
        `<span class="panel-summary-text">${linkedPlaces.length > 0 ? `本篇关联 ${linkedPlaces.length} 处` : `全集 ${state.bundle.places.length} 处风物`}</span>` +
        `<div class="segmented-mini">` +
        `<button type="button" class="${!showAll ? 'is-active' : ''}" data-action="set-place-browse" data-all="0">本篇风物</button>` +
        `<button type="button" class="${showAll ? 'is-active' : ''}" data-action="set-place-browse" data-all="1">全部 ${esc(state.bundle.places.length)} 处</button>` +
        `</div>` +
        `</div>` +
        emptyNote +
        cardsHtml +
        `</div>`
      );
    }

    const tax = state.index.taxonomyMaps;
    const dynasty = tax.dynasties[work.dynastyId];
    const genre = tax.genres[work.genreId];
    const diff = tax.difficulties[work.difficultyId];
    const lenBand = tax.lengthBands[work.lengthBandId];
    const purposes = work.purposeIds.map((id) => tax.purposes[id]).filter(Boolean);
    const topics = work.topicIds.map((id) => tax.topics[id]).filter(Boolean);
    const anth = state.anthologyByWorkId[work.id];

    const critiqueSectionHtml = renderCritiquePanel(work, { compact: false });

    const taxPills = [
      { k: '朝代', v: dynasty ? `${dynasty.label}（${dynasty.span}）` : work.dynastyId },
      { k: '文体', v: genre ? genre.label : work.genreId },
      { k: '难度', v: diff ? diff.label : work.difficultyId },
      { k: '篇幅', v: lenBand ? lenBand.label : work.lengthBandId },
      ...purposes.map((p) => ({ k: '意图', v: p.label })),
      ...topics.map((t) => ({ k: '话题', v: t.label }))
    ]
      .map((item) => `<span class="tax-pill"><strong>${esc(item.k)}</strong>${esc(item.v)}</span>`)
      .join('');

    let anthHtml = '';
    if (anth) {
      const sibBtns = anth.siblingWorkIds
        .map((wid) => state.index.worksById[wid])
        .filter(Boolean)
        .map(
          (sw) =>
            `<button type="button" class="place-work-btn${sw.id === work.id ? ' is-current' : ''}" data-action="select-work" data-work-id="${esc(sw.id)}">${esc(sw.title)}</button>`
        )
        .join('');
      anthHtml =
        `<div class="info-card-block">` +
        `<h3 class="info-card-heading">原书卷次 · 《${esc(anth.anthologyTitle)}》</h3>` +
        `<div class="panel-summary-text">${esc(anth.volumeTitle)} · ${esc(anth.anthologySubtitle)}</div>` +
        `<div class="anthology-siblings">${sibBtns}</div>` +
        `</div>`;
    }

    return (
      `<div class="studio-panel scroll-pane">` +
      critiqueSectionHtml +
      `<div class="info-card-block">` +
      `<h3 class="info-card-heading">多维类目</h3>` +
      `<div class="tax-pill-group">${taxPills}</div>` +
      `</div>` +
      anthHtml +
      `</div>`
    );
  }

  function renderReadView() {
    const filtered = getFilteredWorks();
    const activeWork = state.index.worksById[state.activeWorkId] || filtered[0] || state.bundle.works[0];
    const f = state.filters;
    const tax = state.bundle.taxonomy;
    const filteredActive = hasActiveFilters(true);

    const essayListHtml =
      filtered.length === 0
        ? `<div class="empty-list-msg">当前筛选条件下无匹配篇目，请放宽或重置筛选。</div>`
        : filtered
            .map((w) => {
              const isAct = w.id === activeWork.id;
              const dyn = state.index.taxonomyMaps.dynasties[w.dynastyId];
              const genre = state.index.taxonomyMaps.genres[w.genreId];
              const placeBadges = (w.placeIds || [])
                .map((pid) => state.index.placesById[pid])
                .filter(Boolean)
                .map((pl) => `<span class="micro-badge is-place">${esc(getPlaceShortName(pl))}</span>`)
                .join('');
              const eds = state.editionsByWorkId[w.id] || [];
              const edBadge =
                eds.length > 0
                  ? `<span class="micro-badge is-edition">${esc(eds[0].title)}</span>`
                  : '';

              return (
                `<button type="button" class="essay-item${isAct ? ' is-active' : ''}" data-action="select-work" data-work-id="${esc(w.id)}">` +
                `<div class="essay-item-top">` +
                `<span class="essay-item-title">${esc(w.title)}</span>` +
                `<span class="essay-item-chars">${esc(w.charCount)}字</span>` +
                `</div>` +
                `<div class="essay-item-meta">` +
                `<span>${esc(dyn ? dyn.label : '')} · ${esc(w.author)} · ${esc(genre ? genre.label : '')}</span>` +
                `</div>` +
                `<div class="essay-item-badges">${edBadge}${placeBadges}</div>` +
                `</button>`
              );
            })
            .join('');

    const curIdx = filtered.findIndex((w) => w.id === activeWork.id);
    const prevWork = curIdx > 0 ? filtered[curIdx - 1] : null;
    const nextWork = curIdx >= 0 && curIdx < filtered.length - 1 ? filtered[curIdx + 1] : null;

    if (state.showEditorialRead && !isWorkHydrated(activeWork)) {
      ensureWorkHydrated(activeWork.id);
    }

    const editorialDrawerHtml = state.showEditorialRead
      ? `<section class="editorial-drawer" aria-label="编者按与名句">` +
        `<div class="editorial-section-label">编者按</div>` +
        (activeWork.editorNote
          ? `<p class="editor-note-text">${esc(activeWork.editorNote)}</p>`
          : `<div class="prose-loading">正在展卷《${esc(activeWork.title)}》正文与注译…</div>`) +
        `<div class="editorial-section-label">名句锚点（点击定位原文段落）</div>` +
        `<div class="quotes-chip-row">` +
        (activeWork.famousQuotes || [])
          .map(
            (q) =>
              `<button type="button" class="quote-chip" data-action="jump-quote" data-para-index="${esc(q.paragraphIndex)}">` +
              `<span>“${esc(q.text)}”</span>` +
              `<span class="quote-chip-idx">第${esc(q.paragraphIndex + 1)}段</span>` +
              `</button>`
          )
          .join('') +
        `</div>` +
        `</section>`
      : '';

    return (
      `<div class="view-read${state.mobileDrawerOpen ? ' is-drawer-open' : ''}">` +
      `<div class="mobile-drawer-backdrop" data-action="close-mobile-drawer"></div>` +
      `<aside class="read-left" aria-label="目录与多维筛选">` +
      `<div class="read-drawer-head">` +
      `<span class="read-drawer-title">篇目目录与筛选</span>` +
      `<button type="button" class="reset-btn" data-action="close-mobile-drawer">收起</button>` +
      `</div>` +
      `<div class="read-filter-box">` +
      `<div class="search-wrap">` +
      `<svg class="search-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">` +
      `<circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14"/>` +
      `</svg>` +
      `<input type="text" class="search-input" data-role="search-input" placeholder="检索篇名、作者、名句或正文…" value="${esc(f.query)}">` +
      (f.query ? `<button type="button" class="search-clear-btn" data-action="clear-query" aria-label="清空搜索">×</button>` : '') +
      `</div>` +
      `<div class="facet-grid">` +
      `<div class="facet-field is-full">` +
      `<select class="facet-select${f.editionId ? ' is-filtered' : ''}" data-filter="editionId" aria-label="按选辑筛选">` +
      renderSelectOptions(state.bundle.editions, f.editionId, '选辑：全部') +
      `</select>` +
      `</div>` +
      `<div class="facet-field is-full">` +
      `<select class="facet-select${f.volumeId ? ' is-filtered' : ''}" data-filter="volumeId" aria-label="按古文观止卷次筛选">` +
      renderSelectOptions(getVolumeFilterOptions(), f.volumeId, '卷次：全部') +
      `</select>` +
      `</div>` +
      `<div class="facet-field">` +
      `<select class="facet-select${f.dynastyId ? ' is-filtered' : ''}" data-filter="dynastyId" aria-label="按朝代筛选">` +
      renderSelectOptions(tax.dynasties, f.dynastyId, '朝代：全部') +
      `</select>` +
      `</div>` +
      `<div class="facet-field">` +
      `<select class="facet-select${f.genreId ? ' is-filtered' : ''}" data-filter="genreId" aria-label="按文体筛选">` +
      renderSelectOptions(tax.genres, f.genreId, '文体：全部') +
      `</select>` +
      `</div>` +
      `<div class="facet-field">` +
      `<select class="facet-select${f.purposeId ? ' is-filtered' : ''}" data-filter="purposeId" aria-label="按写作意图筛选">` +
      renderSelectOptions(tax.purposes, f.purposeId, '意图：全部') +
      `</select>` +
      `</div>` +
      `<div class="facet-field">` +
      `<select class="facet-select${f.topicId ? ' is-filtered' : ''}" data-filter="topicId" aria-label="按话题筛选">` +
      renderSelectOptions(tax.topics, f.topicId, '话题：全部') +
      `</select>` +
      `</div>` +
      `<div class="facet-field is-full facet-field-wide">` +
      `<select class="facet-select${f.placeId ? ' is-filtered' : ''}" data-filter="placeId" aria-label="按地标筛选">` +
      renderSelectOptions(state.bundle.places, f.placeId, '地标：全部') +
      `</select>` +
      `</div>` +
      `<div class="facet-field is-full facet-field-wide">` +
      `<select class="facet-select${f.lengthBandId ? ' is-filtered' : ''}" data-filter="lengthBandId" aria-label="按篇幅筛选">` +
      renderSelectOptions(tax.lengthBands, f.lengthBandId, '篇幅：全部') +
      `</select>` +
      `</div>` +
      `</div>` +
      `<div class="facet-footer">` +
      `<span>匹配 <strong>${esc(filtered.length)}</strong> / ${esc(state.bundle.works.length)} 篇</span>` +
      `<button type="button" class="reset-btn" data-action="reset-filters"${filteredActive ? '' : ' disabled'}>重置筛选</button>` +
      `</div>` +
      `</div>` +
      `<div class="essay-list scroll-pane" role="listbox" aria-label="篇目列表">${essayListHtml}</div>` +
      `</aside>` +
      `<main class="read-center" aria-label="善本精读主栏">` +
      `<div class="reading-toolbar-sticky">` +
      `<div class="toolbar-group">` +
      `<button type="button" class="mobile-catalog-btn" data-action="toggle-mobile-drawer">目录与筛选 (${esc(filtered.length)}/${esc(state.bundle.works.length)})</button>` +
      `<span class="mode-pill-static"><span class="mode-dot-bronze"></span>素读 · 点按虚线字词释义</span>` +
      `</div>` +
      `<div class="toolbar-group">` +
      `<button type="button" class="toggle-chip${state.showTranslation ? ' is-on' : ''}" data-action="toggle-translation">白话今译</button>` +
      `<button type="button" class="toggle-chip is-indigo${state.showEditorialRead ? ' is-on' : ''}" data-action="toggle-editorial-read">编者按与名句</button>` +
      `</div>` +
      `</div>` +
      `<div class="reading-scroll scroll-pane" data-role="reading-scroll">` +
      `<article class="reading-measure">` +
      renderWorkHeader(activeWork, 'focus-place-read', true) +
      editorialDrawerHtml +
      `<div class="prose-body">${renderReadingProse(activeWork, 'R')}</div>` +
      `<footer class="reading-nav-footer">` +
      `<button type="button" class="reading-nav-btn" data-action="select-work" data-work-id="${esc(prevWork ? prevWork.id : '')}"${prevWork ? '' : ' disabled'}>` +
      `${prevWork ? `← 上一篇：${esc(prevWork.title)}` : '← 已是首篇'}` +
      `</button>` +
      `<button type="button" class="reading-nav-btn" data-action="select-work" data-work-id="${esc(nextWork ? nextWork.id : '')}"${nextWork ? '' : ' disabled'}>` +
      `${nextWork ? `下一篇：${esc(nextWork.title)} →` : '已是末篇 →'}` +
      `</button>` +
      `</footer>` +
      `</article>` +
      `</div>` +
      `</main>` +
      `<aside class="read-right" aria-label="研读辅助工作台">` +
      `<div class="studio-tabs" role="tablist">` +
      `<button type="button" class="studio-tab-btn${state.studioTab === 'graph' ? ' is-active' : ''}" data-action="set-studio-tab" data-tab="graph" role="tab">局部导图</button>` +
      `<button type="button" class="studio-tab-btn${state.studioTab === 'places' ? ' is-active' : ''}" data-action="set-studio-tab" data-tab="places" role="tab">山川风物</button>` +
      `<button type="button" class="studio-tab-btn${state.studioTab === 'skeleton' ? ' is-active' : ''}" data-action="set-studio-tab" data-tab="skeleton" role="tab">章法评点</button>` +
      `</div>` +
      renderReadStudioPanel(activeWork) +
      `</aside>` +
      `</div>`
    );
  }

  function renderAtlasView() {
    const f = state.filters;
    const tax = state.bundle.taxonomy;
    const totalWorks = state.bundle.works.length;
    const isAllMode = !state.atlasEditionId;
    const useFocusedAllMode = isAllMode && totalWorks > 12;
    const currentEdition = isAllMode ? null : state.index.editionsById[state.atlasEditionId];

    const editionWorks = isAllMode
      ? state.bundle.works
      : currentEdition.orderedWorkIds.map((id) => state.index.worksById[id]).filter(Boolean);

    const matchedWorks = getFilteredWorks(isAllMode ? '' : currentEdition.id);
    const matchedIdSet = new Set(matchedWorks.map((w) => w.id));

    let activeWork = state.index.worksById[state.activeWorkId];
    if (!activeWork || !editionWorks.some((w) => w.id === activeWork.id)) {
      activeWork = matchedWorks[0] || editionWorks[0] || state.bundle.works[0];
      state.activeWorkId = activeWork.id;
      state.pinnedEdgeKey = null;
    }

    const focusedEgo2Hop = useFocusedAllMode
      ? state.index.getEgoGraph(activeWork.id, { depth: 2, maxNodes: 11 })
      : null;

    const canvasWorks = useFocusedAllMode
      ? focusedEgo2Hop.nodes.map((n) => n.work).filter(Boolean)
      : editionWorks;

    const rawGraphEdges = useFocusedAllMode
      ? focusedEgo2Hop.edges
      : isAllMode
        ? state.bundle.relations
        : state.index.getEditionGraph(currentEdition.id).edges;

    const visibleEdges = rawGraphEdges.filter((rel) => state.activeRelationKinds.has(rel.kind));
    const effectiveEdgesForPin = state.atlasFocusActiveOnly
      ? visibleEdges.filter((rel) => rel.fromWorkId === activeWork.id || rel.toWorkId === activeWork.id)
      : visibleEdges;

    const resolvedKey = Graph.resolvePinnedEdge(effectiveEdgesForPin, activeWork.id, state.pinnedEdgeKey);
    state.pinnedEdgeKey = resolvedKey;
    const pinnedEdge = findEdgeByKey(effectiveEdgesForPin, resolvedKey);

    const kindCounts = Object.create(null);
    for (const rel of rawGraphEdges) {
      kindCounts[rel.kind] = (kindCounts[rel.kind] || 0) + 1;
    }

    const allTabLabel = totalWorks > 12 ? '单篇星图' : `全本 ${totalWorks} 篇`;
    const editionTabsHtml =
      state.bundle.editions
        .map(
          (ed) =>
            `<button type="button" class="edition-tab-btn${state.atlasEditionId === ed.id ? ' is-active' : ''}" data-action="select-edition" data-edition-id="${esc(ed.id)}">${esc(ed.title)}</button>`
        )
        .join('') +
      `<button type="button" class="edition-tab-btn${isAllMode ? ' is-active' : ''}" data-action="select-edition" data-edition-id="">${esc(allTabLabel)}</button>`;

    const colophonText = currentEdition
      ? currentEdition.colophon
      : useFocusedAllMode
        ? '以当前篇为中心展开二跳强语义互文（上限 11 篇），避免全库毛线球'
        : `全本 ${totalWorks} 篇跨代选目，分列迁客山水与兴亡史鉴双脉；点选节点精读正文，点选连线或下方关联胶囊锁定互文实证。`;

    const legendPillsHtml = tax.relationKinds
      .map((k) => {
        const isOn = state.activeRelationKinds.has(k.id);
        const cnt = kindCounts[k.id] || 0;
        return (
          `<button type="button" class="rel-legend-btn${isOn ? '' : ' is-off'}" data-action="toggle-rel-kind" data-kind="${esc(k.id)}">` +
          `<span class="rel-dot" data-rel-kind="${esc(k.id)}"></span>` +
          `<span>${esc(k.label)} (${esc(cnt)})</span>` +
          `</button>`
        );
      })
      .join('');

    let layout;
    if (useFocusedAllMode) {
      layout = Graph.buildFocusedConstellationLayout(
        {
          centerId: focusedEgo2Hop.centerId,
          nodes: focusedEgo2Hop.nodes,
          edges: visibleEdges
        },
        state.index.taxonomyMaps,
        {
          width: 760,
          height: 330,
          maxNodes: 11,
          placesById: state.index.placesById
        }
      );
    } else if (isAllMode) {
      layout = Graph.buildDualConstellationLayout(state.index, state.index.taxonomyMaps, {
        width: 760,
        height: 330,
        relations: visibleEdges,
        placesById: state.index.placesById
      });
    } else {
      const edGraph = state.index.getEditionGraph(currentEdition.id);
      layout = Graph.buildEditionLayout(
        { edition: edGraph.edition, nodes: edGraph.nodes, edges: visibleEdges },
        state.index.taxonomyMaps,
        { width: 760, height: 310, placesById: state.index.placesById }
      );
    }

    const atlasAriaLabel = currentEdition
      ? `${currentEdition.title}选辑文脉图谱`
      : useFocusedAllMode
        ? `《${activeWork.title}》单篇二跳文脉星图`
        : `全本${totalWorks}篇双脉文脉星图`;

    const atlasSvg = Graph.renderGraphSvg(layout, {
      activeWorkId: activeWork.id,
      pinnedEdgeKey: resolvedKey,
      matchedWorkIds: matchedIdSet,
      focusActiveOnly: state.atlasFocusActiveOnly,
      taxonomyMaps: state.index.taxonomyMaps,
      markerPrefix: 'atlas',
      ariaLabel: atlasAriaLabel
    });

    const activeIncidentEdges = visibleEdges.filter(
      (e) => e.fromWorkId === activeWork.id || e.toWorkId === activeWork.id
    );

    let evidenceBarHtml = '';
    if (pinnedEdge) {
      const fromW = state.index.worksById[pinnedEdge.fromWorkId];
      const toW = state.index.worksById[pinnedEdge.toWorkId];
      const kindObj = state.index.taxonomyMaps.relationKinds[pinnedEdge.kind];

      const relationPillsHtml = activeIncidentEdges
        .map((rel) => {
          const k = Graph.edgeKey(rel);
          const isSel = k === resolvedKey;
          const isOut = rel.fromWorkId === activeWork.id;
          const otherW = state.index.worksById[isOut ? rel.toWorkId : rel.fromWorkId];
          const arrowDir = isOut ? '→' : '←';
          const rk = state.index.taxonomyMaps.relationKinds[rel.kind];
          return (
            `<button type="button" class="relation-pill${isSel ? ' is-selected' : ''}" data-action="select-edge" data-edge-key="${esc(k)}">` +
            `<span class="rel-dot" data-rel-kind="${esc(rel.kind)}"></span>` +
            `<span class="relation-pill-kind">${esc(rk ? rk.label : rel.kind)}</span>` +
            `<span>${arrowDir} ${esc(otherW.title)}</span>` +
            `</button>`
          );
        })
        .join('');

      evidenceBarHtml =
        `<div class="atlas-evidence-bar" data-role="atlas-evidence-bar">` +
        `<div class="atlas-evidence-header">` +
        `<span class="atlas-evidence-kicker">互文实证条</span>` +
        `<span class="evidence-hint">点选连线或下方关联胶囊切换实证</span>` +
        `</div>` +
        `<div class="atlas-evidence-main" data-role="atlas-evidence-main">` +
        `<span class="rel-badge" data-rel-kind="${esc(pinnedEdge.kind)}">${esc(kindObj ? kindObj.label : pinnedEdge.kind)}</span>` +
        `<span class="evidence-endpoints">` +
        `<button type="button" class="endpoint-link" data-action="select-work" data-work-id="${esc(fromW.id)}">《${esc(fromW.title)}》</button>` +
        `<span>→</span>` +
        `<button type="button" class="endpoint-link" data-action="select-work" data-work-id="${esc(toW.id)}">《${esc(toW.title)}》</button>` +
        `</span>` +
        `<span class="atlas-evidence-text">${esc(pinnedEdge.evidence)}</span>` +
        `</div>` +
        (relationPillsHtml
          ? `<div class="atlas-evidence-switcher"><span class="panel-summary-text">当前篇关联：</span>${relationPillsHtml}</div>`
          : '') +
        `</div>`;
    } else {
      evidenceBarHtml =
        `<div class="atlas-evidence-bar" data-role="atlas-evidence-bar">` +
        `<div class="atlas-evidence-header">` +
        `<span class="atlas-evidence-kicker">互文实证条</span>` +
        `<span class="evidence-hint">点选连线或下方关联胶囊切换实证</span>` +
        `</div>` +
        `<div class="atlas-evidence-main"><span class="panel-summary-text">当前筛选条件下暂无可显示的互文连线，请开启上方关系图例或切换“全图连线”。</span></div>` +
        `</div>`;
    }

    const editionPlaceIds = new Set();
    for (const w of canvasWorks) {
      for (const pid of w.placeIds || []) editionPlaceIds.add(pid);
    }
    const activeWorkPlaceIds = new Set(activeWork.placeIds || []);

    const landmarkStripHtml = state.bundle.places
      .map((pl) => {
        const isWorkLinked = activeWorkPlaceIds.has(pl.id);
        const isEdLinked = editionPlaceIds.has(pl.id);
        const mediaKind = state.index.taxonomyMaps.placeMediaKinds[pl.media.kind];
        const imgSrc = resolveAssetUrl(pl.media.path);
        return (
          `<button type="button" class="landmark-thumb-card${isWorkLinked ? ' is-linked-work' : ''}${isEdLinked ? ' is-linked-edition' : ''}" data-action="open-place-modal" data-place-id="${esc(pl.id)}">` +
          `<div class="landmark-thumb-img-wrap">` +
          `<img src="${esc(imgSrc)}" alt="${esc(pl.media.caption)}" loading="lazy" decoding="async">` +
          (isWorkLinked ? `<span class="thumb-active-dot">本篇</span>` : '') +
          `</div>` +
          `<div class="landmark-thumb-meta">` +
          `<span class="landmark-thumb-name">${esc(getPlaceShortName(pl))}</span>` +
          `<span class="landmark-thumb-sub">${esc(pl.region || '')} · ${esc(mediaKind ? mediaKind.label : '')}</span>` +
          `</div>` +
          `</button>`
        );
      })
      .join('');

    const skeletonDrawer = state.showSkeletonAtlas
      ? `<section class="editorial-drawer critique-atlas-drawer" aria-label="章法评点">` +
        renderCritiquePanel(activeWork, { compact: true }) +
        `</section>`
      : '';

    const quotesDrawer = state.showQuotesAtlas
      ? `<section class="editorial-drawer">` +
        `<div class="editorial-section-label">名句锚点（点击定位段落）</div>` +
        `<div class="quotes-chip-row">` +
        (activeWork.famousQuotes || [])
          .map(
            (q) =>
              `<button type="button" class="quote-chip" data-action="jump-quote" data-para-index="${esc(q.paragraphIndex)}">` +
              `<span>“${esc(q.text)}”</span>` +
              `<span class="quote-chip-idx">第${esc(q.paragraphIndex + 1)}段</span>` +
              `</button>`
          )
          .join('') +
        `</div>` +
        `</section>`
      : '';

    const filterCountActive = hasActiveFilters(false);
    const renderedEdgeCount = state.atlasFocusActiveOnly ? activeIncidentEdges.length : visibleEdges.length;

    return (
      `<div class="view-atlas">` +
      `<section class="atlas-ribbon" aria-label="选辑切换与筛选工具带">` +
      `<div class="atlas-ribbon-top">` +
      `<div class="edition-tabs" role="tablist">${editionTabsHtml}</div>` +
      `<p class="edition-colophon" title="${esc(colophonText)}">${esc(colophonText)}</p>` +
      `</div>` +
      `<div class="atlas-ribbon-controls">` +
      `<div class="atlas-facets">` +
      `<select class="facet-select atlas-select${f.dynastyId ? ' is-filtered' : ''}" data-filter="dynastyId" aria-label="朝代">` +
      renderSelectOptions(tax.dynasties, f.dynastyId, '朝代') +
      `</select>` +
      `<select class="facet-select atlas-select${f.genreId ? ' is-filtered' : ''}" data-filter="genreId" aria-label="文体">` +
      renderSelectOptions(tax.genres, f.genreId, '文体') +
      `</select>` +
      `<select class="facet-select atlas-select${f.purposeId ? ' is-filtered' : ''}" data-filter="purposeId" aria-label="写作意图">` +
      renderSelectOptions(tax.purposes, f.purposeId, '写作意图') +
      `</select>` +
      `<select class="facet-select atlas-select${f.topicId ? ' is-filtered' : ''}" data-filter="topicId" aria-label="话题">` +
      renderSelectOptions(tax.topics, f.topicId, '话题') +
      `</select>` +
      `<select class="facet-select atlas-select${f.placeId ? ' is-filtered' : ''}" data-filter="placeId" aria-label="地标">` +
      renderSelectOptions(state.bundle.places, f.placeId, '地标') +
      `</select>` +
      `<input type="text" class="atlas-search-input" data-role="search-input" placeholder="检索篇目…" value="${esc(f.query)}">` +
      `<button type="button" class="reset-btn" data-action="reset-filters"${filterCountActive ? '' : ' disabled'}>重置</button>` +
      `<span class="panel-summary-text">${esc(matchedWorks.length)}/${esc(editionWorks.length)}篇</span>` +
      `</div>` +
      `<div class="atlas-legend-pills" aria-label="互文关系筛选">${legendPillsHtml}</div>` +
      `</div>` +
      `</section>` +
      `<div class="atlas-body${state.atlasSheetExpanded ? ' is-sheet-expanded' : ''}">` +
      `<section class="atlas-canvas-pane" aria-label="文脉脉络画布与风物横廊">` +
      `<div class="canvas-topbar">` +
      `<div class="canvas-title-group">` +
      `<h2 class="canvas-heading">${esc(
        currentEdition
          ? `选辑脉络 · ${currentEdition.title}`
          : useFocusedAllMode
            ? `单篇星图 · 《${activeWork.title}》`
            : `全本 ${totalWorks} 篇 · 双脉互文星图`
      )}</h2>` +
      `<span class="canvas-subcount">${esc(
        useFocusedAllMode
          ? `${layout.nodes.length} 篇（全库 ${totalWorks} 篇） · ${renderedEdgeCount} 条连线`
          : `${canvasWorks.length} 篇 · ${renderedEdgeCount} 条连线`
      )}</span>` +
      `</div>` +
      `<div class="segmented-mini">` +
      `<button type="button" class="${!state.atlasFocusActiveOnly ? 'is-active' : ''}" data-action="set-atlas-edge-focus" data-focus="0">全图连线</button>` +
      `<button type="button" class="${state.atlasFocusActiveOnly ? 'is-active' : ''}" data-action="set-atlas-edge-focus" data-focus="1">聚焦当前篇</button>` +
      `</div>` +
      `</div>` +
      `<div class="atlas-stage">${atlasSvg}</div>` +
      evidenceBarHtml +
      `<div class="atlas-landmark-strip">` +
      `<div class="landmark-strip-head">` +
      `<span>风物图志横廊（点按展开高清水陆名迹与关联篇目）</span>` +
      `<span>${activeWorkPlaceIds.size > 0 ? '朱色框为本篇关联地标' : `本篇无特定地标，可浏览全部 ${state.bundle.places.length} 处`}</span>` +
      `</div>` +
      `<div class="landmark-strip-grid">${landmarkStripHtml}</div>` +
      `</div>` +
      `</section>` +
      `<aside class="atlas-reading-sheet" aria-label="停靠精读面板">` +
      `<div class="atlas-sheet-toolbar">` +
      `<div class="toolbar-group">` +
      `<button type="button" class="toggle-chip${state.showTranslation ? ' is-on' : ''}" data-action="toggle-translation">今译</button>` +
      `<button type="button" class="toggle-chip is-indigo${state.showSkeletonAtlas ? ' is-on' : ''}" data-action="toggle-skeleton-atlas">章法评点</button>` +
      `<button type="button" class="toggle-chip is-indigo${state.showQuotesAtlas ? ' is-on' : ''}" data-action="toggle-quotes-atlas">名句锚点</button>` +
      `<button type="button" class="toggle-chip is-action-accent" data-action="open-in-read">进入善本精读</button>` +
      `</div>` +
      `<button type="button" class="toggle-chip${state.atlasSheetExpanded ? ' is-on' : ''}" data-action="toggle-sheet-expand">${state.atlasSheetExpanded ? '恢复双屏' : '宽屏专注阅读'}</button>` +
      `</div>` +
      `<div class="atlas-sheet-scroll scroll-pane" data-role="reading-scroll">` +
      `<article class="reading-measure">` +
      renderWorkHeader(activeWork, 'open-place-modal', false) +
      skeletonDrawer +
      quotesDrawer +
      `<div class="prose-body">${renderReadingProse(activeWork, 'A')}</div>` +
      `</article>` +
      `</div>` +
      `</aside>` +
      `</div>` +
      `</div>`
    );
  }

  function renderLandmarkModal() {
    if (!state.modalPlaceId) return '';
    const place = state.index.placesById[state.modalPlaceId];
    if (!place) return '';
    const mediaKind = state.index.taxonomyMaps.placeMediaKinds[place.media.kind];
    const placeData = state.index.getPlaceWithWorks(place.id);
    const imgSrc = resolveAssetUrl(place.media.path);

    const workBtns = placeData.works
      .map((w) => {
        const dyn = state.index.taxonomyMaps.dynasties[w.dynastyId];
        const isCurrent = w.id === state.activeWorkId;
        return (
          `<button type="button" class="place-work-btn${isCurrent ? ' is-current' : ''}" data-action="select-work-from-modal" data-work-id="${esc(w.id)}">` +
          `${esc(dyn ? dyn.label : '')} · ${esc(w.author)}《${esc(w.title)}》` +
          `</button>`
        );
      })
      .join('');

    return (
      `<div class="landmark-modal-backdrop" data-action="close-modal-backdrop" role="dialog" aria-modal="true" aria-label="风物图志详情">` +
      `<div class="landmark-modal">` +
      `<div class="landmark-modal-head">` +
      `<div class="landmark-modal-title-row">` +
      `<span class="brand-seal">风物</span>` +
      `<h2 class="place-card-title">${esc(place.name)}</h2>` +
      `<span class="micro-badge is-place">${esc(mediaKind ? mediaKind.label : place.media.kind)}</span>` +
      `</div>` +
      `<button type="button" class="landmark-modal-close" data-action="close-place-modal">关闭 · Esc</button>` +
      `</div>` +
      `<div class="landmark-modal-body">` +
      `<div class="landmark-modal-media">` +
      `<img src="${esc(imgSrc)}" alt="${esc(place.media.caption)}" loading="lazy" decoding="async">` +
      `</div>` +
      `<div class="landmark-modal-grid">` +
      `<div class="place-modern-line">${esc(place.region || '')}${place.modernName ? ` · ${esc(place.modernName)}` : ''}</div>` +
      `<p class="place-caption">${esc(place.media.caption)}</p>` +
      (place.summary ? `<p class="place-summary">${esc(place.summary)}</p>` : '') +
      `<div>` +
      `<div class="editorial-section-label">关联名篇（按年代先后）</div>` +
      `<div class="place-works-list">${workBtns}</div>` +
      `</div>` +
      `<div class="place-provenance">图源作者：${esc(place.media.author)} · 协议：${esc(place.media.license)}</div>` +
      `</div>` +
      `</div>` +
      `</div>` +
      `</div>`
    );
  }

  function removeGlossPopoverDom() {
    const existing = document.getElementById('gloss-popover-node');
    if (existing) existing.remove();
  }

  function mountGlossPopover() {
    removeGlossPopoverDom();
    if (!state.openGloss) return;
    const { word, note, rect } = state.openGloss;
    const pop = document.createElement('div');
    pop.id = 'gloss-popover-node';
    pop.className = 'gloss-popover';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '字词释义');
    pop.innerHTML =
      `<div class="gloss-popover-head">` +
      `<span class="gloss-popover-word">${esc(word)}</span>` +
      `<button type="button" class="gloss-popover-close" data-action="close-gloss" aria-label="关闭释义">×</button>` +
      `</div>` +
      `<p class="gloss-popover-note">${esc(note)}</p>`;

    document.body.appendChild(pop);

    const popRect = pop.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = rect.left + rect.width / 2 - popRect.width / 2;
    left = Math.max(12, Math.min(left, vw - popRect.width - 12));

    let top = rect.bottom + 8;
    if (top + popRect.height > vh - 12) {
      top = Math.max(12, rect.top - popRect.height - 8);
    }

    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function closeGloss() {
    if (!state.openGloss) return;
    state.openGloss = null;
    removeGlossPopoverDom();
    document.querySelectorAll('.gloss-term.is-open').forEach((el) => el.classList.remove('is-open'));
  }

  function renderApp(options) {
    const opts = options || {};
    const app = document.getElementById('app');

    let savedCaret = null;
    if (opts.preserveSearchFocus) {
      const activeEl = document.activeElement;
      if (activeEl && activeEl.getAttribute('data-role') === 'search-input') {
        savedCaret = {
          start: activeEl.selectionStart,
          end: activeEl.selectionEnd
        };
      }
    }

    let savedReadingScrollTop = null;
    if (opts.preserveReadingScroll) {
      const scroller = app.querySelector('[data-role="reading-scroll"]');
      if (scroller) savedReadingScrollTop = scroller.scrollTop;
    }

    ensureActiveWorkValid();
    ensureWorkHydrated(state.activeWorkId);

    app.innerHTML =
      renderHeader() +
      `<div class="workspace-stage">` +
      (state.view === 'read' ? renderReadView() : renderAtlasView()) +
      `</div>` +
      renderLandmarkModal();

    syncUrlState();

    if (savedCaret) {
      const nextInput = app.querySelector('[data-role="search-input"]');
      if (nextInput) {
        nextInput.focus();
        try {
          nextInput.setSelectionRange(savedCaret.start, savedCaret.end);
        } catch (_err) {
          // Ignore selection range errors
        }
      }
    }

    if (savedReadingScrollTop !== null) {
      const scroller = app.querySelector('[data-role="reading-scroll"]');
      if (scroller) scroller.scrollTop = savedReadingScrollTop;
    }

    if (state.openGloss) {
      closeGloss();
    }

    const readingScroll = app.querySelector('[data-role="reading-scroll"]');
    if (readingScroll) {
      readingScroll.addEventListener('scroll', closeGloss, { passive: true });
    }
  }

  function jumpToParagraphRange(startIdx, endIdx, highlightClass) {
    closeGloss();
    const from = Math.min(startIdx, endIdx);
    const to = Math.max(startIdx, endIdx);
    const cls = highlightClass || 'is-move-highlighted';

    document
      .querySelectorAll('.prose-para-block.is-quote-highlighted, .prose-para-block.is-move-highlighted')
      .forEach((el) => {
        el.classList.remove('is-quote-highlighted', 'is-move-highlighted');
      });

    const targets = [];
    for (let i = from; i <= to; i += 1) {
      const node = document.querySelector(`.prose-para-block[data-para-index="${i}"]`);
      if (node) targets.push(node);
    }
    if (targets.length === 0) return;

    targets[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    for (const node of targets) {
      node.classList.add(cls);
    }

    if (highlightTimer) clearTimeout(highlightTimer);
    highlightTimer = setTimeout(() => {
      for (const node of targets) {
        node.classList.remove(cls);
      }
    }, 2800);
  }

  function jumpToQuoteParagraph(paraIndex) {
    jumpToParagraphRange(paraIndex, paraIndex, 'is-quote-highlighted');
  }

  function switchView(nextView) {
    if (nextView !== 'read' && nextView !== 'atlas') return;
    state.view = nextView;
    state.mobileDrawerOpen = false;
    if (nextView === 'atlas') {
      ensureEditionContainsWork(state.activeWorkId);
    }
    closeGloss();
    renderApp();
  }

  function handleActionClick(target) {
    const action = target.getAttribute('data-action');
    if (!action) return;

    if (action === 'switch-view') {
      switchView(target.getAttribute('data-view'));
      return;
    }

    if (action === 'open-in-atlas') {
      ensureEditionContainsWork(state.activeWorkId);
      state.view = 'atlas';
      state.mobileDrawerOpen = false;
      closeGloss();
      renderApp();
      return;
    }

    if (action === 'open-in-read') {
      state.view = 'read';
      state.mobileDrawerOpen = false;
      closeGloss();
      renderApp();
      return;
    }

    if (action === 'toggle-mobile-drawer') {
      state.mobileDrawerOpen = !state.mobileDrawerOpen;
      closeGloss();
      renderApp({ preserveReadingScroll: true });
      return;
    }

    if (action === 'close-mobile-drawer') {
      state.mobileDrawerOpen = false;
      renderApp({ preserveReadingScroll: true });
      return;
    }

    if (action === 'select-work') {
      const wid = target.getAttribute('data-work-id');
      if (wid && state.index.worksById[wid]) {
        state.activeWorkId = wid;
        state.pinnedEdgeKey = null;
        state.focusedPlaceIdRead = null;
        state.mobileDrawerOpen = false;
        closeGloss();
        renderApp();
      }
      return;
    }

    if (action === 'select-work-from-modal') {
      const wid = target.getAttribute('data-work-id');
      if (wid && state.index.worksById[wid]) {
        state.activeWorkId = wid;
        state.pinnedEdgeKey = null;
        state.modalPlaceId = null;
        if (state.view === 'atlas') {
          ensureEditionContainsWork(wid);
        }
        closeGloss();
        renderApp();
      }
      return;
    }

    if (action === 'clear-query') {
      state.filters.query = '';
      renderApp({ preserveSearchFocus: true });
      return;
    }

    if (action === 'reset-filters') {
      resetAllFilters();
      renderApp();
      return;
    }

    if (action === 'toggle-translation') {
      state.showTranslation = !state.showTranslation;
      renderApp({ preserveReadingScroll: true });
      return;
    }

    if (action === 'toggle-editorial-read') {
      state.showEditorialRead = !state.showEditorialRead;
      renderApp({ preserveReadingScroll: true });
      return;
    }

    if (action === 'toggle-skeleton-atlas') {
      state.showSkeletonAtlas = !state.showSkeletonAtlas;
      renderApp({ preserveReadingScroll: true });
      return;
    }

    if (action === 'toggle-quotes-atlas') {
      state.showQuotesAtlas = !state.showQuotesAtlas;
      renderApp({ preserveReadingScroll: true });
      return;
    }

    if (action === 'toggle-sheet-expand') {
      state.atlasSheetExpanded = !state.atlasSheetExpanded;
      renderApp({ preserveReadingScroll: true });
      return;
    }

    if (action === 'set-atlas-edge-focus') {
      state.atlasFocusActiveOnly = target.getAttribute('data-focus') === '1';
      renderApp({ preserveReadingScroll: true });
      return;
    }

    if (action === 'jump-quote') {
      const pIdx = Number(target.getAttribute('data-para-index'));
      if (Number.isInteger(pIdx)) {
        jumpToQuoteParagraph(pIdx);
      }
      return;
    }

    if (action === 'jump-para-range') {
      const startIdx = Number(target.getAttribute('data-para-start'));
      const endIdx = Number(target.getAttribute('data-para-end'));
      if (Number.isInteger(startIdx) && Number.isInteger(endIdx)) {
        jumpToParagraphRange(startIdx, endIdx, 'is-move-highlighted');
      }
      return;
    }

    if (action === 'set-studio-tab') {
      const tab = target.getAttribute('data-tab');
      if (tab) {
        state.studioTab = tab;
        renderApp({ preserveReadingScroll: true });
      }
      return;
    }

    if (action === 'set-ego-depth') {
      const d = Number(target.getAttribute('data-depth'));
      state.egoDepth = d === 2 ? 2 : 1;
      renderApp({ preserveReadingScroll: true });
      return;
    }

    if (action === 'set-place-browse') {
      state.placeBrowseAllRead = target.getAttribute('data-all') === '1';
      renderApp({ preserveReadingScroll: true });
      return;
    }

    if (action === 'focus-place-read') {
      const pid = target.getAttribute('data-place-id');
      state.studioTab = 'places';
      state.placeBrowseAllRead = false;
      state.focusedPlaceIdRead = pid;
      renderApp({ preserveReadingScroll: true });
      return;
    }

    if (action === 'select-edge') {
      const key = target.getAttribute('data-edge-key');
      if (key) {
        state.pinnedEdgeKey = key;
        renderApp({ preserveReadingScroll: true });
      }
      return;
    }

    if (action === 'select-edition') {
      const edId = target.getAttribute('data-edition-id') || '';
      state.atlasEditionId = edId;
      state.pinnedEdgeKey = null;
      if (edId) {
        const ed = state.index.editionsById[edId];
        if (ed && !ed.orderedWorkIds.includes(state.activeWorkId)) {
          state.activeWorkId = ed.orderedWorkIds[0];
        }
      }
      renderApp();
      return;
    }

    if (action === 'toggle-rel-kind') {
      const kind = target.getAttribute('data-kind');
      if (kind) {
        if (state.activeRelationKinds.has(kind)) {
          state.activeRelationKinds.delete(kind);
        } else {
          state.activeRelationKinds.add(kind);
        }
        renderApp({ preserveReadingScroll: true });
      }
      return;
    }

    if (action === 'open-place-modal') {
      const pid = target.getAttribute('data-place-id');
      if (pid && state.index.placesById[pid]) {
        state.modalPlaceId = pid;
        closeGloss();
        renderApp({ preserveReadingScroll: true });
      }
      return;
    }

    if (action === 'close-place-modal') {
      state.modalPlaceId = null;
      renderApp({ preserveReadingScroll: true });
      return;
    }

    if (action === 'close-modal-backdrop') {
      if (target.classList.contains('landmark-modal-backdrop')) {
        state.modalPlaceId = null;
        renderApp({ preserveReadingScroll: true });
      }
      return;
    }

    if (action === 'toggle-gloss') {
      const glossId = target.getAttribute('data-gloss-id');
      if (state.openGloss && state.openGloss.id === glossId) {
        closeGloss();
        return;
      }
      closeGloss();
      target.classList.add('is-open');
      state.openGloss = {
        id: glossId,
        word: target.getAttribute('data-gloss-word') || '',
        note: target.getAttribute('data-gloss-note') || '',
        rect: target.getBoundingClientRect()
      };
      mountGlossPopover();
      return;
    }

    if (action === 'close-gloss') {
      closeGloss();
    }
  }

  function bindGlobalEvents() {
    document.addEventListener('click', (evt) => {
      const pop = document.getElementById('gloss-popover-node');
      const glossBtn = evt.target.closest('[data-action="toggle-gloss"]');
      if (pop && !pop.contains(evt.target) && !glossBtn) {
        closeGloss();
      }

      if (evt.target.classList && evt.target.classList.contains('landmark-modal-backdrop')) {
        handleActionClick(evt.target);
        return;
      }

      const actionTarget = evt.target.closest('[data-action]');
      if (actionTarget) {
        if (actionTarget.getAttribute('data-action') === 'close-modal-backdrop') {
          return;
        }
        handleActionClick(actionTarget);
      }
    });

    document.addEventListener('change', (evt) => {
      const filterKey = evt.target.getAttribute('data-filter');
      if (!filterKey) return;
      state.filters[filterKey] = evt.target.value;
      if (filterKey === 'editionId' && evt.target.value) {
        state.atlasEditionId = evt.target.value;
      }
      const filtered = state.view === 'atlas'
        ? getFilteredWorks(state.atlasEditionId)
        : getFilteredWorks();
      if (filtered.length > 0 && !filtered.some((w) => w.id === state.activeWorkId)) {
        state.activeWorkId = filtered[0].id;
        state.pinnedEdgeKey = null;
      }
      renderApp();
    });

    document.addEventListener('input', (evt) => {
      if (evt.target.getAttribute('data-role') !== 'search-input') return;
      state.filters.query = evt.target.value;
      if (state.filters.query && state.filters.query.trim()) {
        ensureFullCorpusHydrated();
      }
      const filtered = state.view === 'atlas'
        ? getFilteredWorks(state.atlasEditionId)
        : getFilteredWorks();
      if (filtered.length > 0 && !filtered.some((w) => w.id === state.activeWorkId)) {
        state.activeWorkId = filtered[0].id;
        state.pinnedEdgeKey = null;
      }
      renderApp({ preserveSearchFocus: true });
    });

    document.addEventListener('keydown', (evt) => {
      if (evt.key === 'Escape') {
        if (state.openGloss) {
          closeGloss();
          return;
        }
        if (state.modalPlaceId) {
          state.modalPlaceId = null;
          renderApp({ preserveReadingScroll: true });
          return;
        }
        if (state.mobileDrawerOpen) {
          state.mobileDrawerOpen = false;
          renderApp({ preserveReadingScroll: true });
        }
        return;
      }

      if (evt.altKey && !evt.ctrlKey && !evt.metaKey) {
        if (evt.key === '1') {
          evt.preventDefault();
          switchView('read');
        } else if (evt.key === '2') {
          evt.preventDefault();
          switchView('atlas');
        }
      }
    });

    window.addEventListener('resize', closeGloss);
  }

  function renderFatalError(title, details) {
    const app = document.getElementById('app');
    const items = Array.isArray(details)
      ? `<ul>${details.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>`
      : `<p>${esc(details)}</p>`;
    app.innerHTML =
      `<div class="error-state">` +
      `<div class="error-card">` +
      `<h2>${esc(title)}</h2>` +
      items +
      `</div>` +
      `</div>`;
  }

  function isValidBootBundle(bundle) {
    return Boolean(
      bundle &&
      typeof bundle === 'object' &&
      bundle.taxonomy &&
      typeof bundle.taxonomy === 'object' &&
      Array.isArray(bundle.taxonomy.relationKinds) &&
      Array.isArray(bundle.anthologies) &&
      Array.isArray(bundle.editions) &&
      Array.isArray(bundle.places) &&
      Array.isArray(bundle.works) &&
      bundle.works.length > 0 &&
      Array.isArray(bundle.relations)
    );
  }

  async function fetchJson(url) {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) {
      throw new Error(`加载失败 ${url} (HTTP ${res.status})`);
    }
    return res.json();
  }

  async function boot() {
    if (!Schema || !Graph) {
      renderFatalError('核心模块未加载', '未能读取 js/guwen/schema.js 或 js/guwen/graph.js。');
      return;
    }

    try {
      let bundle = null;
      let loadedFromFullFallback = false;

      try {
        const bootData = await fetchJson(resolveAssetUrl(BOOT_BUNDLE_PATH, 'boot'));
        if (isValidBootBundle(bootData)) {
          bundle = bootData;
        }
      } catch (_err) {
        // Fallback to legacy 6-file bundle when boot_bundle.json is absent
      }

      if (!bundle) {
        const [taxonomy, anthologies, editions, places, works, relations] = await Promise.all([
          fetchJson(resolveAssetUrl(DEFAULT_DATA_PATHS.taxonomy, 'taxonomy')),
          fetchJson(resolveAssetUrl(DEFAULT_DATA_PATHS.anthologies, 'anthologies')),
          fetchJson(resolveAssetUrl(DEFAULT_DATA_PATHS.editions, 'editions')),
          fetchJson(resolveAssetUrl(DEFAULT_DATA_PATHS.places, 'places')),
          fetchJson(resolveAssetUrl(DEFAULT_DATA_PATHS.works, 'works')),
          fetchJson(resolveAssetUrl(DEFAULT_DATA_PATHS.relations, 'relations'))
        ]);
        bundle = { taxonomy, anthologies, editions, places, works, relations };
        loadedFromFullFallback = true;
      }

      if (!isValidBootBundle(bundle)) {
        renderFatalError('语料边界校验未通过', '语料缺少必要的分类、篇目、地标、选辑或互文数据。');
        return;
      }

      state.bundle = bundle;
      state.stats = {
        works: bundle.works.length,
        places: bundle.places.length,
        anthologies: bundle.anthologies.length,
        editions: bundle.editions.length,
        relations: bundle.relations.length
      };
      state.index = Schema.buildCorpusIndex(bundle);
      buildAuxiliaryLookups(bundle);

      state.hydratedWorkIds.clear();
      for (const w of bundle.works) {
        if (isWorkHydrated(w)) {
          state.hydratedWorkIds.add(w.id);
        }
      }
      state.fullSearchHydrated = loadedFromFullFallback || state.hydratedWorkIds.size >= bundle.works.length;

      for (const rk of bundle.taxonomy.relationKinds) {
        state.activeRelationKinds.add(rk.id);
      }

      readInitialUrlParams();
      if (state.view === 'atlas') {
        ensureEditionContainsWork(state.activeWorkId);
      }
      ensureWorkHydrated(state.activeWorkId);

      bindGlobalEvents();
      renderApp();
    } catch (err) {
      renderFatalError(
        '无法加载语料数据',
        `${err.message}。请通过本地静态服务器从仓库根目录访问本页面（避免直接 file:// 打开）。`
      );
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
