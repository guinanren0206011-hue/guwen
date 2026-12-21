(function (root, factory) {
  let schemaDep = null;
  if (typeof module === 'object' && module.exports) {
    try {
      schemaDep = require('./schema.js');
    } catch (_err) {
      schemaDep = null;
    }
  }
  if (!schemaDep && root && root.GuwenSchema) {
    schemaDep = root.GuwenSchema;
  }
  const api = factory(schemaDep);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.GuwenGraph = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (SchemaDep) {
  'use strict';

  const CN_NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
  const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  const SAFE_ID_RE = /[^a-zA-Z0-9_-]/g;

  const DEFAULT_PLACE_SHORT_NAMES = {
    place_yueyanglou: '岳阳楼',
    place_zuiwengting: '醉翁亭',
    place_chibi: '黄州赤壁',
    place_yongzhou: '永州西山',
    place_lanting: '绍兴兰亭'
  };

  const CANONICAL_ROW1_IDS = [
    'w_lantingjixu',
    'w_shidexishan',
    'w_loushiming',
    'w_yueyanglouji',
    'w_zuiwengtingji',
    'w_qianchibifu'
  ];

  const CANONICAL_ROW2_IDS = [
    'w_guoqinlun',
    'w_efanggongfu',
    'w_lingguanzhuanxu',
    'w_liuguolun'
  ];

  function fallbackEscapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function esc(str) {
    if (SchemaDep && typeof SchemaDep.escapeHtml === 'function') {
      return SchemaDep.escapeHtml(str);
    }
    if (typeof globalThis !== 'undefined' && globalThis.GuwenSchema && typeof globalThis.GuwenSchema.escapeHtml === 'function') {
      return globalThis.GuwenSchema.escapeHtml(str);
    }
    return fallbackEscapeHtml(str);
  }

  function safeColor(color) {
    return typeof color === 'string' && HEX_COLOR_RE.test(color) ? color : '#5E574E';
  }

  function safeIdToken(token) {
    return String(token || 'x').replace(SAFE_ID_RE, '_');
  }

  function round1(val) {
    return Math.round(val * 10) / 10;
  }

  function formatShortTitle(title, maxLen) {
    const str = String(title || '');
    const limit = maxLen || 7;
    if (str.length <= limit) return str;
    return str.slice(0, limit - 1) + '…';
  }

  function getPlaceShortName(placeId, placesById) {
    if (!placeId) return '';
    const placeObj = placesById && placesById[placeId];
    if (DEFAULT_PLACE_SHORT_NAMES[placeId]) {
      return DEFAULT_PLACE_SHORT_NAMES[placeId];
    }
    if (placeObj && placeObj.name) {
      return placeObj.name.length <= 5 ? placeObj.name : placeObj.name.slice(0, 4);
    }
    return String(placeId).replace(/^place_/, '').slice(0, 6);
  }

  function edgeKey(edge) {
    if (!edge || !edge.fromWorkId || !edge.toWorkId || !edge.kind) {
      return '';
    }
    return `${edge.fromWorkId}::${edge.toWorkId}::${edge.kind}`;
  }

  function resolvePinnedEdge(edges, activeWorkId, prevPinnedEdgeKey) {
    if (!Array.isArray(edges) || edges.length === 0) {
      return null;
    }

    if (typeof prevPinnedEdgeKey === 'string' && prevPinnedEdgeKey.length > 0) {
      for (let i = 0; i < edges.length; i += 1) {
        if (edgeKey(edges[i]) === prevPinnedEdgeKey) {
          return prevPinnedEdgeKey;
        }
      }
    }

    if (typeof activeWorkId === 'string' && activeWorkId.length > 0) {
      for (let i = 0; i < edges.length; i += 1) {
        if (edges[i] && edges[i].fromWorkId === activeWorkId) {
          return edgeKey(edges[i]);
        }
      }
      for (let i = 0; i < edges.length; i += 1) {
        if (edges[i] && edges[i].toWorkId === activeWorkId) {
          return edgeKey(edges[i]);
        }
      }
    }

    const firstKey = edgeKey(edges[0]);
    return firstKey || null;
  }

  function clipLineToRect(fromX, fromY, toX, toY, halfW, halfH, pad) {
    const dx = toX - fromX;
    const dy = toY - fromY;
    if (dx === 0 && dy === 0) {
      return { x: toX, y: toY };
    }
    const w = halfW + pad;
    const h = halfH + pad;
    const scaleX = dx !== 0 ? w / Math.abs(dx) : Infinity;
    const scaleY = dy !== 0 ? h / Math.abs(dy) : Infinity;
    const t = Math.min(scaleX, scaleY, 1);
    return {
      x: toX - dx * t,
      y: toY - dy * t
    };
  }

  function resolveNodeOverlaps(nodes, width, height, padding) {
    const gap = padding || 6;
    const margin = 4;
    const maxIter = 48;

    for (let iter = 0; iter < maxIter; iter += 1) {
      let moved = false;
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = nodes[i];
          const b = nodes[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const minX = (a.width + b.width) / 2 + gap;
          const minY = (a.height + b.height) / 2 + gap;
          const overlapX = minX - Math.abs(dx);
          const overlapY = minY - Math.abs(dy);

          if (overlapX > 0 && overlapY > 0) {
            moved = true;
            const aFixed = Boolean(a.isCenter);
            const bFixed = Boolean(b.isCenter);
            const shareA = aFixed ? 0 : bFixed ? 1 : 0.5;
            const shareB = bFixed ? 0 : aFixed ? 1 : 0.5;

            if (overlapX < overlapY) {
              const sign = dx === 0 ? (i % 2 === 0 ? 1 : -1) : dx > 0 ? 1 : -1;
              a.x -= sign * overlapX * shareA;
              b.x += sign * overlapX * shareB;
            } else {
              const sign = dy === 0 ? (j % 2 === 0 ? 1 : -1) : dy > 0 ? 1 : -1;
              a.y -= sign * overlapY * shareA;
              b.y += sign * overlapY * shareB;
            }
          }
        }
      }

      for (let k = 0; k < nodes.length; k += 1) {
        const n = nodes[k];
        if (n.isCenter) continue;
        const minCx = n.width / 2 + margin;
        const maxCx = width - n.width / 2 - margin;
        const minCy = n.height / 2 + margin;
        const maxCy = height - n.height / 2 - margin;
        if (maxCx >= minCx) {
          n.x = Math.max(minCx, Math.min(maxCx, n.x));
        }
        if (maxCy >= minCy) {
          n.y = Math.max(minCy, Math.min(maxCy, n.y));
        }
      }

      if (!moved) break;
    }

    for (let k = 0; k < nodes.length; k += 1) {
      nodes[k].x = round1(nodes[k].x);
      nodes[k].y = round1(nodes[k].y);
    }
  }

  function groupEdgesByPair(edges) {
    const pairGroups = new Map();
    const sorted = (Array.isArray(edges) ? edges : [])
      .slice()
      .sort((a, b) => edgeKey(a).localeCompare(edgeKey(b)));

    for (const rel of sorted) {
      if (!rel || !rel.fromWorkId || !rel.toWorkId) continue;
      const a = rel.fromWorkId < rel.toWorkId ? rel.fromWorkId : rel.toWorkId;
      const b = rel.fromWorkId < rel.toWorkId ? rel.toWorkId : rel.fromWorkId;
      const pk = `${a}|${b}`;
      if (!pairGroups.has(pk)) pairGroups.set(pk, []);
      pairGroups.get(pk).push(rel);
    }
    return pairGroups;
  }

  function getRelationMeta(kind, taxonomyMaps) {
    const map = taxonomyMaps && taxonomyMaps.relationKinds ? taxonomyMaps.relationKinds : null;
    const item = map && map[kind] ? map[kind] : null;
    return {
      color: safeColor(item && item.color),
      label: item && item.label ? item.label : String(kind || '')
    };
  }

  function getDynastyLabel(dynastyId, taxonomyMaps) {
    const map = taxonomyMaps && taxonomyMaps.dynasties ? taxonomyMaps.dynasties : null;
    const item = map && map[dynastyId] ? map[dynastyId] : null;
    return item && item.label ? item.label : String(dynastyId || '');
  }

  function buildEgoLayout(egoData, taxonomyMaps, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const width = Number.isFinite(opts.width) && opts.width > 0 ? opts.width : 340;
    const height = Number.isFinite(opts.height) && opts.height > 0 ? opts.height : 290;
    const rawNodes = Array.isArray(egoData && egoData.nodes) ? egoData.nodes : [];
    const rawEdges = Array.isArray(egoData && egoData.edges) ? egoData.edges : [];
    const centerId = (egoData && egoData.centerId) || (rawNodes[0] && rawNodes[0].id) || null;

    const cx = width / 2;
    const cy = height / 2;

    const hop1 = rawNodes
      .filter((n) => n && n.hop === 1)
      .slice()
      .sort((a, b) => {
        const ya = a.work && Number.isFinite(a.work.yearApprox) ? a.work.yearApprox : 0;
        const yb = b.work && Number.isFinite(b.work.yearApprox) ? b.work.yearApprox : 0;
        return ya - yb || String(a.id).localeCompare(String(b.id));
      });

    const hop2 = rawNodes
      .filter((n) => n && n.hop === 2)
      .slice()
      .sort((a, b) => {
        const ya = a.work && Number.isFinite(a.work.yearApprox) ? a.work.yearApprox : 0;
        const yb = b.work && Number.isFinite(b.work.yearApprox) ? b.work.yearApprox : 0;
        return ya - yb || String(a.id).localeCompare(String(b.id));
      });

    const hasHop2 = hop2.length > 0;
    const cardW = hasHop2
      ? Math.max(58, Math.min(82, Math.floor(width * 0.195)))
      : Math.max(70, Math.min(92, Math.floor(width * 0.26)));
    const cardH = hasHop2
      ? Math.max(24, Math.min(30, Math.floor(height * 0.095)))
      : Math.max(28, Math.min(34, Math.floor(height * 0.115)));
    const centerW = Math.min(width * 0.31, cardW + (hasHop2 ? 8 : 12));
    const centerH = cardH + 4;

    const layoutNodes = [];
    const nodeMap = Object.create(null);

    const centerNode = rawNodes.find((n) => n && n.id === centerId);
    if (centerNode && centerNode.work) {
      const w = centerNode.work;
      const item = {
        id: centerNode.id,
        hop: 0,
        isCenter: true,
        x: round1(cx),
        y: round1(cy),
        width: round1(centerW),
        height: round1(centerH),
        title: w.title || '',
        shortTitle: formatShortTitle(w.title, hasHop2 ? 6 : 7),
        author: w.author || '',
        dynastyLabel: getDynastyLabel(w.dynastyId, taxonomyMaps),
        subtitle: `${getDynastyLabel(w.dynastyId, taxonomyMaps)} · ${w.author || ''}`,
        work: w
      };
      layoutNodes.push(item);
      nodeMap[item.id] = item;
    }

    const rx1 = hasHop2
      ? Math.min(width * 0.26, Math.max(centerW / 2 + cardW / 2 + 6, width * 0.24))
      : Math.min(width / 2 - cardW / 2 - 8, Math.max(centerW / 2 + cardW / 2 + 8, width * 0.34));
    const ry1 = hasHop2
      ? Math.min(height * 0.24, Math.max(centerH / 2 + cardH / 2 + 8, height * 0.22))
      : Math.min(height / 2 - cardH / 2 - 10, Math.max(centerH / 2 + cardH / 2 + 12, height * 0.34));

    const angleByNodeId = Object.create(null);
    hop1.forEach((node, idx) => {
      const angle = -Math.PI / 2 + (2 * Math.PI * idx) / Math.max(hop1.length, 1);
      angleByNodeId[node.id] = angle;
      const w = node.work || {};
      const item = {
        id: node.id,
        hop: 1,
        isCenter: false,
        x: round1(cx + rx1 * Math.cos(angle)),
        y: round1(cy + ry1 * Math.sin(angle)),
        width: round1(cardW),
        height: round1(cardH),
        title: w.title || '',
        shortTitle: formatShortTitle(w.title, hasHop2 ? 5 : 6),
        author: w.author || '',
        dynastyLabel: getDynastyLabel(w.dynastyId, taxonomyMaps),
        subtitle: `${getDynastyLabel(w.dynastyId, taxonomyMaps)} · ${w.author || ''}`,
        work: w
      };
      layoutNodes.push(item);
      nodeMap[item.id] = item;
    });

    const rx2 = Math.min(width / 2 - cardW / 2 - 5, Math.max(rx1 + cardW * 0.65, width * 0.40));
    const ry2 = Math.min(height / 2 - cardH / 2 - 5, Math.max(ry1 + cardH * 1.4, height * 0.42));

    if (hop2.length > 0) {
      const hop1Set = new Set(hop1.map((n) => n.id));
      const ranked = hop2.map((node, fallbackIdx) => {
        const parentAngles = [];
        for (const rel of rawEdges) {
          if (rel.fromWorkId === node.id && hop1Set.has(rel.toWorkId)) {
            parentAngles.push(angleByNodeId[rel.toWorkId]);
          } else if (rel.toWorkId === node.id && hop1Set.has(rel.fromWorkId)) {
            parentAngles.push(angleByNodeId[rel.fromWorkId]);
          }
        }
        const avg =
          parentAngles.length > 0
            ? Math.atan2(
                parentAngles.reduce((sum, a) => sum + Math.sin(a), 0),
                parentAngles.reduce((sum, a) => sum + Math.cos(a), 0)
              )
            : -Math.PI / 2 + (2 * Math.PI * fallbackIdx) / Math.max(hop2.length, 1);
        return { node, avg };
      });
      ranked.sort((a, b) => a.avg - b.avg || String(a.node.id).localeCompare(String(b.node.id)));

      const stagger = hop1.length > 0 ? Math.PI / hop1.length : 0;
      const startAngle = -Math.PI / 2 + stagger;
      const cardW2 = Math.max(54, cardW - 4);
      const cardH2 = Math.max(22, cardH - 2);

      ranked.forEach((entry, idx) => {
        const angle = startAngle + (2 * Math.PI * idx) / ranked.length;
        const w = entry.node.work || {};
        const item = {
          id: entry.node.id,
          hop: 2,
          isCenter: false,
          x: round1(cx + rx2 * Math.cos(angle)),
          y: round1(cy + ry2 * Math.sin(angle)),
          width: round1(cardW2),
          height: round1(cardH2),
          title: w.title || '',
          shortTitle: formatShortTitle(w.title, 5),
          author: w.author || '',
          dynastyLabel: getDynastyLabel(w.dynastyId, taxonomyMaps),
          subtitle: `${getDynastyLabel(w.dynastyId, taxonomyMaps)} · ${w.author || ''}`,
          work: w
        };
        layoutNodes.push(item);
        nodeMap[item.id] = item;
      });
    }

    resolveNodeOverlaps(layoutNodes, width, height, hasHop2 ? 4 : 6);

    const pairGroups = groupEdgesByPair(rawEdges);
    const layoutEdges = [];
    for (const group of pairGroups.values()) {
      const total = group.length;
      group.forEach((rel, idx) => {
        const pFrom = nodeMap[rel.fromWorkId];
        const pTo = nodeMap[rel.toWorkId];
        if (!pFrom || !pTo) return;

        const startPt = clipLineToRect(pTo.x, pTo.y, pFrom.x, pFrom.y, pFrom.width / 2, pFrom.height / 2, 2);
        const endPt = clipLineToRect(pFrom.x, pFrom.y, pTo.x, pTo.y, pTo.width / 2, pTo.height / 2, 4);

        const mx = (startPt.x + endPt.x) / 2;
        const my = (startPt.y + endPt.y) / 2;
        const dx = endPt.x - startPt.x;
        const dy = endPt.y - startPt.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;

        let bend = 0;
        if (total > 1) {
          bend = (idx - (total - 1) / 2) * 24;
        } else if (pFrom.hop > 0 && pTo.hop > 0) {
          bend = 14;
        }

        const cpx = round1(Math.max(10, Math.min(width - 10, mx + nx * bend)));
        const cpy = round1(Math.max(10, Math.min(height - 10, my + ny * bend)));
        const sx = round1(startPt.x);
        const sy = round1(startPt.y);
        const ex = round1(endPt.x);
        const ey = round1(endPt.y);
        const meta = getRelationMeta(rel.kind, taxonomyMaps);

        layoutEdges.push({
          key: edgeKey(rel),
          fromWorkId: rel.fromWorkId,
          toWorkId: rel.toWorkId,
          kind: rel.kind,
          kindLabel: meta.label,
          color: meta.color,
          evidence: rel.evidence || '',
          start: { x: sx, y: sy },
          control: { x: cpx, y: cpy },
          end: { x: ex, y: ey },
          path: `M ${sx} ${sy} Q ${cpx} ${cpy} ${ex} ${ey}`
        });
      });
    }

    const guides = [
      { type: 'ellipse', cx: round1(cx), cy: round1(cy), rx: round1(rx1), ry: round1(ry1), dashed: true }
    ];
    if (hasHop2) {
      guides.push({ type: 'ellipse', cx: round1(cx), cy: round1(cy), rx: round1(rx2), ry: round1(ry2), dashed: true });
    }

    return {
      mode: 'ego',
      width,
      height,
      centerId,
      nodes: layoutNodes,
      edges: layoutEdges,
      guides
    };
  }

  function buildEditionLayout(editionGraph, taxonomyMaps, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const width = Number.isFinite(opts.width) && opts.width > 0 ? opts.width : 760;
    const height = Number.isFinite(opts.height) && opts.height > 0 ? opts.height : 310;
    const placesById =
      opts.placesById ||
      (taxonomyMaps && taxonomyMaps.placesById) ||
      (editionGraph && editionGraph.placesById) ||
      null;

    const rawNodes = Array.isArray(editionGraph && editionGraph.nodes) ? editionGraph.nodes : [];
    const rawEdges = Array.isArray(editionGraph && editionGraph.edges) ? editionGraph.edges : [];
    const count = rawNodes.length;

    const maxCardW = count > 0 ? Math.floor((width - 36) / count - 14) : 118;
    const cardW = Math.max(76, Math.min(118, maxCardW));
    const cardH = Math.max(42, Math.min(50, Math.round(height * 0.16)));

    const leftPad = Math.max(cardW / 2 + 18, count <= 4 ? width * 0.14 : width * 0.105);
    const rightPad = width - leftPad;
    const baseY = height * 0.54;
    const archLift = Math.min(32, height * 0.105);

    const layoutNodes = [];
    const nodeMap = Object.create(null);
    const placeBadges = [];

    rawNodes.forEach((n, idx) => {
      if (!n || !n.work) return;
      const t = count > 1 ? idx / (count - 1) : 0.5;
      const x = round1(leftPad + (rightPad - leftPad) * t);
      const y = round1(baseY - archLift * Math.sin(Math.PI * t));
      const w = n.work;
      const orderNum = Number.isInteger(n.order) ? n.order : idx + 1;
      const orderNumeral = CN_NUMERALS[orderNum - 1] || String(orderNum);

      let placeBadge = null;
      if (Array.isArray(w.placeIds) && w.placeIds.length > 0) {
        const pid = w.placeIds[0];
        const badgeLabel = getPlaceShortName(pid, placesById);
        placeBadge = {
          nodeId: n.id,
          placeId: pid,
          label: badgeLabel,
          x: round1(x),
          y: round1(y + cardH / 2 + 14),
          width: 62,
          height: 17
        };
        placeBadges.push(placeBadge);
      }

      const item = {
        id: n.id,
        idx,
        order: orderNum,
        orderNumeral,
        x,
        y,
        width: round1(cardW),
        height: round1(cardH),
        title: w.title || '',
        shortTitle: formatShortTitle(w.title, 7),
        author: w.author || '',
        dynastyLabel: getDynastyLabel(w.dynastyId, taxonomyMaps),
        subtitle: `${getDynastyLabel(w.dynastyId, taxonomyMaps)} · ${w.author || ''}`,
        placeBadge,
        work: w
      };
      layoutNodes.push(item);
      nodeMap[item.id] = item;
    });

    const spinePath = layoutNodes
      .map((n, idx) => `${idx === 0 ? 'M' : 'L'} ${n.x} ${n.y}`)
      .join(' ');

    const pairGroups = groupEdgesByPair(rawEdges);
    const layoutEdges = [];

    for (const group of pairGroups.values()) {
      group.forEach((rel, gIdx) => {
        const pFrom = nodeMap[rel.fromWorkId];
        const pTo = nodeMap[rel.toWorkId];
        if (!pFrom || !pTo) return;

        const span = Math.abs(pTo.idx - pFrom.idx);
        const goAbove = group.length > 1
          ? gIdx % 2 === 0
          : span === 1 || (pFrom.idx + pTo.idx) % 2 === 1;
        const dirSign = goAbove ? -1 : 1;

        const fromBottomOffset = !goAbove && pFrom.placeBadge ? 25 : 3;
        const toBottomOffset = !goAbove && pTo.placeBadge ? 27 : 5;
        const startY = round1(pFrom.y + dirSign * (pFrom.height / 2 + (goAbove ? 3 : fromBottomOffset)));
        const endY = round1(pTo.y + dirSign * (pTo.height / 2 + (goAbove ? 5 : toBottomOffset)));

        const lateralShift = group.length > 1 ? (gIdx - (group.length - 1) / 2) * 14 : 0;
        const startX = round1(pFrom.x + (pTo.x > pFrom.x ? 10 : -10) + lateralShift * 0.5);
        const endX = round1(pTo.x + (pTo.x > pFrom.x ? -10 : 10) + lateralShift * 0.5);

        const arcHeight = 40 + span * 20 + Math.floor(gIdx / 2) * 24 + (group.length > 1 ? gIdx * 10 : 0);
        const cpx = round1((startX + endX) / 2 + lateralShift * 0.35);
        const cpy = round1(Math.max(14, Math.min(height - 14, (startY + endY) / 2 + dirSign * arcHeight)));

        const meta = getRelationMeta(rel.kind, taxonomyMaps);
        layoutEdges.push({
          key: edgeKey(rel),
          fromWorkId: rel.fromWorkId,
          toWorkId: rel.toWorkId,
          kind: rel.kind,
          kindLabel: meta.label,
          color: meta.color,
          evidence: rel.evidence || '',
          start: { x: startX, y: startY },
          control: { x: cpx, y: cpy },
          end: { x: endX, y: endY },
          path: `M ${startX} ${startY} Q ${cpx} ${cpy} ${endX} ${endY}`
        });
      });
    }

    return {
      mode: 'edition',
      width,
      height,
      edition: (editionGraph && editionGraph.edition) || null,
      spinePath,
      placeBadges,
      nodes: layoutNodes,
      edges: layoutEdges
    };
  }

  function extractAllEdgesFromIndex(corpusIndex, options) {
    if (options && Array.isArray(options.relations)) {
      return options.relations;
    }
    if (corpusIndex && Array.isArray(corpusIndex.relations)) {
      return corpusIndex.relations;
    }
    if (!corpusIndex || !corpusIndex.worksById || typeof corpusIndex.getEgoGraph !== 'function') {
      return [];
    }
    const seen = new Set();
    const collected = [];
    const workIds = Object.keys(corpusIndex.worksById).sort();
    for (const wid of workIds) {
      const ego = corpusIndex.getEgoGraph(wid, { depth: 1 });
      if (!ego || !Array.isArray(ego.edges)) continue;
      for (const rel of ego.edges) {
        const k = edgeKey(rel);
        if (k && !seen.has(k)) {
          seen.add(k);
          collected.push(rel);
        }
      }
    }
    return collected;
  }

  function buildDualConstellationLayout(corpusIndex, taxonomyMaps, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const width = Number.isFinite(opts.width) && opts.width > 0 ? opts.width : 760;
    const height = Number.isFinite(opts.height) && opts.height > 0 ? opts.height : 330;

    const worksById = (corpusIndex && corpusIndex.worksById) || {};
    const placesById =
      opts.placesById ||
      (corpusIndex && corpusIndex.placesById) ||
      (taxonomyMaps && taxonomyMaps.placesById) ||
      null;
    const effectiveTax = taxonomyMaps || (corpusIndex && corpusIndex.taxonomyMaps) || {};

    const allWorks = Object.keys(worksById)
      .sort()
      .map((id) => worksById[id])
      .filter(Boolean);

    const row1Set = new Set(CANONICAL_ROW1_IDS);
    const row2Set = new Set(CANONICAL_ROW2_IDS);

    const hasCanonical = allWorks.some((w) => row1Set.has(w.id) || row2Set.has(w.id));

    let row1Works = [];
    let row2Works = [];

    if (hasCanonical) {
      row1Works = CANONICAL_ROW1_IDS.map((id) => worksById[id]).filter(Boolean);
      row2Works = CANONICAL_ROW2_IDS.map((id) => worksById[id]).filter(Boolean);
      const placed = new Set([...row1Works.map((w) => w.id), ...row2Works.map((w) => w.id)]);
      const extras = allWorks
        .filter((w) => !placed.has(w.id))
        .sort((a, b) => (a.yearApprox || 0) - (b.yearApprox || 0) || a.id.localeCompare(b.id));
      for (const w of extras) {
        const isHistory = w.genreId === 'shilun' || (Array.isArray(w.topicIds) && w.topicIds.includes('xingwang_de_shi'));
        if (isHistory) row2Works.push(w);
        else row1Works.push(w);
      }
    } else {
      const sorted = allWorks
        .slice()
        .sort((a, b) => (a.yearApprox || 0) - (b.yearApprox || 0) || a.id.localeCompare(b.id));
      for (const w of sorted) {
        const isHistory = w.genreId === 'shilun' || (Array.isArray(w.topicIds) && w.topicIds.includes('xingwang_de_shi'));
        if (isHistory) row2Works.push(w);
        else row1Works.push(w);
      }
      if (row2Works.length === 0 && row1Works.length > 1) {
        const mid = Math.ceil(row1Works.length / 2);
        row2Works = row1Works.slice(mid);
        row1Works = row1Works.slice(0, mid);
      } else if (row1Works.length === 0 && row2Works.length > 1) {
        const mid = Math.ceil(row2Works.length / 2);
        row1Works = row2Works.slice(0, mid);
        row2Works = row2Works.slice(mid);
      }
    }

    const row1Y = round1(height * 0.35);
    const row2Y = round1(height * 0.72);
    const dividerY = round1((row1Y + row2Y) / 2);
    const cardH = Math.max(38, Math.min(44, Math.round(height * 0.135)));

    const cardW1 = row1Works.length > 0
      ? Math.max(72, Math.min(106, Math.floor((width - 28) / row1Works.length - 12)))
      : 104;
    const cardW2 = row2Works.length > 0
      ? Math.max(76, Math.min(116, Math.floor((width - 28) / row2Works.length - 14)))
      : 112;

    const layoutNodes = [];
    const nodeMap = Object.create(null);

    const r1Left = Math.max(cardW1 / 2 + 14, width * 0.09);
    const r1Right = width - r1Left;
    row1Works.forEach((w, idx) => {
      const t = row1Works.length > 1 ? idx / (row1Works.length - 1) : 0.5;
      const x = round1(r1Left + (r1Right - r1Left) * t);
      const pid = Array.isArray(w.placeIds) && w.placeIds.length > 0 ? w.placeIds[0] : null;
      const item = {
        id: w.id,
        row: 1,
        idx,
        x,
        y: row1Y,
        width: round1(cardW1),
        height: round1(cardH),
        title: w.title || '',
        shortTitle: formatShortTitle(w.title, 6),
        author: w.author || '',
        dynastyLabel: getDynastyLabel(w.dynastyId, effectiveTax),
        subtitle: `${getDynastyLabel(w.dynastyId, effectiveTax)} · ${w.author || ''}`,
        placeId: pid,
        placeLabel: pid ? getPlaceShortName(pid, placesById) : '',
        work: w
      };
      layoutNodes.push(item);
      nodeMap[item.id] = item;
    });

    const r2Left = Math.max(cardW2 / 2 + 24, row2Works.length <= 4 ? width * 0.17 : width * 0.10);
    const r2Right = width - r2Left;
    row2Works.forEach((w, idx) => {
      const t = row2Works.length > 1 ? idx / (row2Works.length - 1) : 0.5;
      const x = round1(r2Left + (r2Right - r2Left) * t);
      const pid = Array.isArray(w.placeIds) && w.placeIds.length > 0 ? w.placeIds[0] : null;
      const item = {
        id: w.id,
        row: 2,
        idx,
        x,
        y: row2Y,
        width: round1(cardW2),
        height: round1(cardH),
        title: w.title || '',
        shortTitle: formatShortTitle(w.title, 6),
        author: w.author || '',
        dynastyLabel: getDynastyLabel(w.dynastyId, effectiveTax),
        subtitle: `${getDynastyLabel(w.dynastyId, effectiveTax)} · ${w.author || ''}`,
        placeId: pid,
        placeLabel: pid ? getPlaceShortName(pid, placesById) : '',
        work: w
      };
      layoutNodes.push(item);
      nodeMap[item.id] = item;
    });

    const allEdges = extractAllEdgesFromIndex(corpusIndex, opts);
    const pairGroups = groupEdgesByPair(allEdges);
    const layoutEdges = [];

    for (const group of pairGroups.values()) {
      group.forEach((rel, gIdx) => {
        const pFrom = nodeMap[rel.fromWorkId];
        const pTo = nodeMap[rel.toWorkId];
        if (!pFrom || !pTo) return;

        let sx;
        let sy;
        let ex;
        let ey;
        let cpx;
        let cpy;

        if (pFrom.row === pTo.row) {
          const span = Math.abs(pTo.idx - pFrom.idx);
          const isRow1 = pFrom.row === 1;
          const dirSign = isRow1 ? -1 : 1;
          const lateralShift = group.length > 1 ? (gIdx - (group.length - 1) / 2) * 12 : 0;
          sx = round1(pFrom.x + (pTo.x > pFrom.x ? 8 : -8) + lateralShift * 0.4);
          ex = round1(pTo.x + (pTo.x > pFrom.x ? -8 : 8) + lateralShift * 0.4);
          sy = round1(pFrom.y + dirSign * (pFrom.height / 2 + 2));
          ey = round1(pTo.y + dirSign * (pTo.height / 2 + 4));
          const arcH = 22 + span * 15 + gIdx * 16;
          cpx = round1((sx + ex) / 2 + lateralShift * 0.3);
          cpy = round1(Math.max(12, Math.min(height - 12, sy + dirSign * arcH)));
        } else {
          const fromTop = pFrom.row === 1;
          sx = round1(pFrom.x);
          ex = round1(pTo.x);
          sy = round1(pFrom.y + (fromTop ? pFrom.height / 2 + 2 : -(pFrom.height / 2 + 2)));
          ey = round1(pTo.y + (fromTop ? -(pTo.height / 2 + 4) : pTo.height / 2 + 4));
          cpx = round1((sx + ex) / 2 + (gIdx - (group.length - 1) / 2) * 22);
          cpy = round1((sy + ey) / 2);
        }

        const meta = getRelationMeta(rel.kind, effectiveTax);
        layoutEdges.push({
          key: edgeKey(rel),
          fromWorkId: rel.fromWorkId,
          toWorkId: rel.toWorkId,
          kind: rel.kind,
          kindLabel: meta.label,
          color: meta.color,
          evidence: rel.evidence || '',
          start: { x: sx, y: sy },
          control: { x: cpx, y: cpy },
          end: { x: ex, y: ey },
          path: `M ${sx} ${sy} Q ${cpx} ${cpy} ${ex} ${ey}`
        });
      });
    }

    const lanes = [
      { id: 'lane_qianke', label: '迁客与山水脉络', y: round1(row1Y - cardH / 2 - 12), color: '#8B6B35' },
      { id: 'lane_xingwang', label: '兴亡史鉴脉络', y: round1(row2Y - cardH / 2 - 12), color: '#4A4756' }
    ];

    return {
      mode: 'full',
      width,
      height,
      dividerY,
      lanes,
      nodes: layoutNodes,
      edges: layoutEdges
    };
  }

  function buildArrowMarkersSvg(layout, taxonomyMaps, markerPrefix) {
    const kindColorMap = Object.create(null);
    if (taxonomyMaps && taxonomyMaps.relationKinds) {
      for (const kId of Object.keys(taxonomyMaps.relationKinds)) {
        const item = taxonomyMaps.relationKinds[kId];
        if (item && item.id) {
          kindColorMap[item.id] = safeColor(item.color);
        }
      }
    }
    for (const edge of layout.edges || []) {
      if (edge && edge.kind && !kindColorMap[edge.kind]) {
        kindColorMap[edge.kind] = safeColor(edge.color);
      }
    }

    const prefix = safeIdToken(markerPrefix);
    return Object.keys(kindColorMap)
      .sort()
      .map((kindId) => {
        const color = safeColor(kindColorMap[kindId]);
        const safeKind = safeIdToken(kindId);
        return (
          `<marker id="${esc(prefix)}-arrow-${esc(safeKind)}" viewBox="0 0 10 10" refX="8.2" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">` +
          `<path d="M 1 1.8 L 8.8 5 L 1 8.2 z" fill="${esc(color)}"></path>` +
          `</marker>`
        );
      })
      .join('');
  }

  function renderGraphSvg(layout, options) {
    if (!layout || !Array.isArray(layout.nodes)) {
      return '<svg class="graph-svg" viewBox="0 0 340 290" role="img" aria-label="文脉关系图谱"></svg>';
    }

    const opts = options && typeof options === 'object' ? options : {};
    const activeWorkId = typeof opts.activeWorkId === 'string' ? opts.activeWorkId : layout.centerId || '';
    const pinnedEdgeKey = typeof opts.pinnedEdgeKey === 'string' ? opts.pinnedEdgeKey : '';
    const focusActiveOnly = Boolean(opts.focusActiveOnly);
    const markerPrefix = safeIdToken(opts.markerPrefix || layout.mode || 'guwen');
    const ariaLabel =
      opts.ariaLabel ||
      (layout.mode === 'ego'
        ? '局部互文关系导图'
        : layout.mode === 'edition'
          ? '善本选辑文脉图谱'
          : '全本十篇双脉文脉星图');

    let matchedSet = null;
    if (opts.matchedWorkIds instanceof Set) {
      matchedSet = opts.matchedWorkIds;
    } else if (Array.isArray(opts.matchedWorkIds)) {
      matchedSet = new Set(opts.matchedWorkIds);
    }

    const rawEdges = Array.isArray(layout.edges) ? layout.edges : [];
    const dimmedBucket = [];
    const incidentBucket = [];
    const pinnedBucket = [];

    for (const edge of rawEdges) {
      if (!edge) continue;
      const k = edge.key || edgeKey(edge);
      const isPinned = Boolean(pinnedEdgeKey && k === pinnedEdgeKey);
      const isIncident = Boolean(
        activeWorkId && (edge.fromWorkId === activeWorkId || edge.toWorkId === activeWorkId)
      );

      if (focusActiveOnly && activeWorkId && !isIncident) {
        continue;
      }

      if (isPinned) {
        pinnedBucket.push({ edge, key: k, layer: 'pinned', isPinned: true, isIncident });
      } else if (isIncident || !activeWorkId) {
        incidentBucket.push({ edge, key: k, layer: 'incident', isPinned: false, isIncident: true });
      } else {
        dimmedBucket.push({ edge, key: k, layer: 'dimmed', isPinned: false, isIncident: false });
      }
    }

    const orderedEdges = [...dimmedBucket, ...incidentBucket, ...pinnedBucket];

    const edgesSvg = orderedEdges
      .map(({ edge, key, layer, isPinned }) => {
        const color = safeColor(edge.color);
        const safeKind = safeIdToken(edge.kind);
        const strokeW = isPinned ? 2.6 : layer === 'incident' ? 1.85 : 1.35;
        const opacity = isPinned ? 1 : layer === 'incident' ? 0.88 : 0.22;
        const groupClass =
          `graph-edge-group` +
          (isPinned ? ' is-pinned is-selected' : '') +
          (layer === 'dimmed' ? ' is-dimmed' : '');

        const haloPath = isPinned
          ? `<path class="edge-halo" d="${esc(edge.path)}" fill="none" stroke="${esc(color)}" stroke-width="6.5" stroke-opacity="0.22" stroke-linecap="round"></path>`
          : '';

        return (
          `<g class="${groupClass}" data-edge-key="${esc(key)}" data-edge-layer="${esc(layer)}" data-rel-kind="${esc(edge.kind)}">` +
          haloPath +
          `<path class="edge-visible" d="${esc(edge.path)}" fill="none" stroke="${esc(color)}" stroke-width="${strokeW}" stroke-opacity="${opacity}" marker-end="url(#${esc(markerPrefix)}-arrow-${esc(safeKind)})"></path>` +
          `<path class="graph-edge-hit" d="${esc(edge.path)}" fill="none" stroke="transparent" stroke-width="14" data-action="select-edge" data-edge-key="${esc(key)}"></path>` +
          `</g>`
        );
      })
      .join('');

    let pinnedEdgeObj = null;
    if (pinnedBucket.length > 0) {
      pinnedEdgeObj = pinnedBucket[0].edge;
    }

    let backgroundGuidesSvg = '';
    if (layout.mode === 'ego' && Array.isArray(layout.guides)) {
      backgroundGuidesSvg = layout.guides
        .map(
          (g, idx) =>
            `<ellipse cx="${g.cx}" cy="${g.cy}" rx="${g.rx}" ry="${g.ry}" fill="none" stroke="${idx === 0 ? '#E7DEC9' : '#ECE4D2'}" stroke-dasharray="${idx === 0 ? '3 4' : '2 5'}" stroke-width="1"></ellipse>`
        )
        .join('');
    } else if (layout.mode === 'edition' && layout.spinePath) {
      backgroundGuidesSvg = `<path d="${esc(layout.spinePath)}" fill="none" stroke="#DDD3C3" stroke-width="1.5" stroke-dasharray="4 5"></path>`;
    } else if (layout.mode === 'full') {
      const divider = `<line x1="22" y1="${layout.dividerY}" x2="${layout.width - 22}" y2="${layout.dividerY}" stroke="#E5DCCB" stroke-dasharray="3 5" stroke-width="1"></line>`;
      const laneLabels = (layout.lanes || [])
        .map(
          (lane) =>
            `<text x="20" y="${lane.y}" font-family="Songti SC, STSong, Noto Serif SC, SimSun, serif" font-size="11" fill="${esc(safeColor(lane.color))}" font-weight="700">${esc(lane.label)}</text>`
        )
        .join('');
      backgroundGuidesSvg = divider + laneLabels;
    }

    const nodesSvg = layout.nodes
      .map((node) => {
        const isActive = node.id === activeWorkId;
        const isMatched = !matchedSet || matchedSet.has(node.id);
        const isPinnedEndpoint = Boolean(
          pinnedEdgeObj && (pinnedEdgeObj.fromWorkId === node.id || pinnedEdgeObj.toWorkId === node.id)
        );
        const rx = round1(node.x - node.width / 2);
        const ry = round1(node.y - node.height / 2);
        const fill = isActive ? '#FFFDF8' : node.hop === 2 ? '#F4EFE4' : '#FCF9F2';
        const stroke = isActive ? '#9E3B33' : isPinnedEndpoint ? '#8B6B35' : '#C7B9A3';
        const strokeW = isActive ? 1.9 : isPinnedEndpoint ? 1.35 : 1.05;
        const titleColor = isActive ? '#9E3B33' : '#1F1D1A';

        const titleFontSize = layout.mode === 'edition' ? 12.5 : layout.mode === 'full' ? 11.5 : isActive ? 11.5 : 10;
        const subFontSize = layout.mode === 'edition' ? 9.5 : 8.5;
        const titleDy = node.height <= 28 ? -2 : -3;
        const subDy = node.height <= 28 ? 9 : 11;

        const innerSeal = isActive
          ? `<rect x="${round1(rx + 2.5)}" y="${round1(ry + 2.5)}" width="${round1(node.width - 5)}" height="${round1(node.height - 5)}" rx="2.5" fill="none" stroke="rgba(158,59,51,0.35)" stroke-width="0.75"></rect>`
          : '';

        let extraSvg = '';
        if (layout.mode === 'edition' && node.orderNumeral) {
          extraSvg +=
            `<rect x="${round1(rx - 8)}" y="${round1(ry - 9)}" width="20" height="18" rx="3" fill="${isActive ? '#9E3B33' : '#F1EADF'}" stroke="${isActive ? '#9E3B33' : '#C7B9A3'}" stroke-width="1"></rect>` +
            `<text x="${round1(rx + 2)}" y="${round1(ry + 3.5)}" text-anchor="middle" font-family="Songti SC, STSong, Noto Serif SC, SimSun, serif" font-size="10.5" font-weight="700" fill="${isActive ? '#FCF9F2' : '#5E574E'}">${esc(node.orderNumeral)}</text>`;
        }
        if (layout.mode === 'edition' && node.placeBadge) {
          const b = node.placeBadge;
          extraSvg +=
            `<rect x="${round1(b.x - b.width / 2)}" y="${round1(b.y - b.height / 2)}" width="${b.width}" height="${b.height}" rx="8.5" fill="rgba(46,91,107,0.1)" stroke="rgba(46,91,107,0.34)" stroke-width="0.9"></rect>` +
            `<text x="${b.x}" y="${round1(b.y + 3.5)}" text-anchor="middle" font-size="9" fill="#2E5B6B">${esc(b.label)}</text>`;
        }
        if (layout.mode === 'full' && node.placeLabel) {
          extraSvg += `<circle cx="${round1(rx + node.width - 8)}" cy="${round1(ry + 8)}" r="3.2" fill="#2E5B6B"><title>${esc(node.placeLabel)}</title></circle>`;
        }

        return (
          `<g class="graph-node${isActive ? ' is-active' : ''}${isMatched ? '' : ' is-dimmed'}" data-action="select-work" data-node-id="${esc(node.id)}" data-work-id="${esc(node.id)}">` +
          `<rect class="node-card" x="${rx}" y="${ry}" width="${node.width}" height="${node.height}" rx="4.5" fill="${fill}" stroke="${stroke}" stroke-width="${strokeW}"></rect>` +
          innerSeal +
          extraSvg +
          `<text x="${node.x}" y="${round1(node.y + titleDy)}" text-anchor="middle" font-family="Songti SC, STSong, Noto Serif SC, SimSun, serif" font-size="${titleFontSize}" font-weight="700" fill="${titleColor}">${esc(node.shortTitle)}</text>` +
          `<text x="${node.x}" y="${round1(node.y + subDy)}" text-anchor="middle" font-size="${subFontSize}" fill="#5E574E">${esc(node.subtitle)}</text>` +
          `</g>`
        );
      })
      .join('');

    return (
      `<svg class="graph-svg" viewBox="0 0 ${layout.width} ${layout.height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(ariaLabel)}">` +
      `<defs>${buildArrowMarkersSvg(layout, opts.taxonomyMaps, markerPrefix)}</defs>` +
      backgroundGuidesSvg +
      edgesSvg +
      nodesSvg +
      `</svg>`
    );
  }

  return Object.freeze({
    CN_NUMERALS: Object.freeze(CN_NUMERALS.slice()),
    edgeKey,
    resolvePinnedEdge,
    buildEgoLayout,
    buildEditionLayout,
    buildDualConstellationLayout,
    renderGraphSvg
  });
});
