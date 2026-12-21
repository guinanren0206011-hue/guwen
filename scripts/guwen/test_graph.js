'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const Schema = require('../../js/guwen/schema.js');
const Graph = require('../../js/guwen/graph.js');

const REPO_ROOT = path.resolve(__dirname, '../..');

function loadRealBundle() {
  const readJson = (name) =>
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'data', name), 'utf8'));
  return {
    taxonomy: readJson('taxonomy.json'),
    anthologies: readJson('anthologies.json'),
    editions: readJson('editions.json'),
    places: readJson('places_sample.json'),
    works: readJson('works_sample.json'),
    relations: readJson('relations_sample.json')
  };
}

function assertNoNodeOverlap(nodes, label) {
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i];
      const b = nodes[j];
      const overlapX = (a.width + b.width) / 2 - Math.abs(a.x - b.x);
      const overlapY = (a.height + b.height) / 2 - Math.abs(a.y - b.y);
      assert.strictEqual(
        overlapX > 0 && overlapY > 0,
        false,
        `${label}: nodes "${a.id}" and "${b.id}" overlap (overlapX=${overlapX.toFixed(1)}, overlapY=${overlapY.toFixed(1)})`
      );
    }
  }
}

function assertNodesInBounds(layout, label) {
  for (const n of layout.nodes) {
    assert.ok(
      n.x - n.width / 2 >= 0 && n.x + n.width / 2 <= layout.width,
      `${label}: node "${n.id}" x out of bounds [${n.x - n.width / 2}, ${n.x + n.width / 2}] in width ${layout.width}`
    );
    assert.ok(
      n.y - n.height / 2 >= 0 && n.y + n.height / 2 <= layout.height,
      `${label}: node "${n.id}" y out of bounds [${n.y - n.height / 2}, ${n.y + n.height / 2}] in height ${layout.height}`
    );
  }
}

function runTest(name, fn) {
  try {
    fn();
    console.log(`  ok - ${name}`);
  } catch (err) {
    console.error(`  FAIL - ${name}`);
    throw err;
  }
}

const bundle = loadRealBundle();
const validation = Schema.validateCorpus(bundle);
assert.strictEqual(validation.ok, true, validation.errors.join('; '));
const index = Schema.buildCorpusIndex(bundle);

runTest('edgeKey generates canonical key and handles invalid input', () => {
  assert.strictEqual(
    Graph.edgeKey({ fromWorkId: 'w_liuguolun', toWorkId: 'w_guoqinlun', kind: 'responds_to' }),
    'w_liuguolun::w_guoqinlun::responds_to'
  );
  assert.strictEqual(Graph.edgeKey(null), '');
  assert.strictEqual(Graph.edgeKey({ fromWorkId: 'a' }), '');
});

runTest('resolvePinnedEdge retains pinned edge when present, switches deterministically on activeWork change, and handles empty edges', () => {
  const edges = [
    { fromWorkId: 'w_a', toWorkId: 'w_b', kind: 'responds_to', evidence: 'e1' },
    { fromWorkId: 'w_b', toWorkId: 'w_c', kind: 'same_event', evidence: 'e2' },
    { fromWorkId: 'w_c', toWorkId: 'w_a', kind: 'echoes_motif', evidence: 'e3' }
  ];

  // Retains prevPinnedEdgeKey when still present in edges
  assert.strictEqual(
    Graph.resolvePinnedEdge(edges, 'w_b', 'w_c::w_a::echoes_motif'),
    'w_c::w_a::echoes_motif'
  );

  // Switches deterministically on activeWork change (prefers outgoing over incoming)
  assert.strictEqual(
    Graph.resolvePinnedEdge(edges, 'w_b', null),
    'w_b::w_c::same_event'
  );
  assert.strictEqual(
    Graph.resolvePinnedEdge(edges, 'w_a', 'missing::edge::key'),
    'w_a::w_b::responds_to'
  );

  // Falls back to incoming when activeWork has no outgoing edges
  const incomingOnly = [
    { fromWorkId: 'w_x', toWorkId: 'w_y', kind: 'mentor_peer', evidence: 'e4' },
    { fromWorkId: 'w_z', toWorkId: 'w_target', kind: 'same_event', evidence: 'e5' }
  ];
  assert.strictEqual(
    Graph.resolvePinnedEdge(incomingOnly, 'w_target', null),
    'w_z::w_target::same_event'
  );

  // Falls back to edges[0] when activeWork is not incident to any edge
  assert.strictEqual(
    Graph.resolvePinnedEdge(incomingOnly, 'w_isolated', null),
    'w_x::w_y::mentor_peer'
  );

  // Handles empty or non-array edges
  assert.strictEqual(Graph.resolvePinnedEdge([], 'w_a', 'w_a::w_b::responds_to'), null);
  assert.strictEqual(Graph.resolvePinnedEdge(null, 'w_a', null), null);
});

runTest('buildEgoLayout produces deterministic non-overlapping coordinates for all 10 works at depth 1 and 2', () => {
  for (const work of bundle.works) {
    for (const depth of [1, 2]) {
      const ego = index.getEgoGraph(work.id, { depth });
      const layoutA = Graph.buildEgoLayout(ego, index.taxonomyMaps);
      const layoutB = Graph.buildEgoLayout(ego, index.taxonomyMaps);

      assert.strictEqual(layoutA.mode, 'ego');
      assert.strictEqual(layoutA.width, 340);
      assert.strictEqual(layoutA.height, 290);
      assert.strictEqual(layoutA.nodes.length, ego.nodes.length);
      assert.strictEqual(layoutA.edges.length, ego.edges.length);

      assert.deepStrictEqual(
        layoutA.nodes.map((n) => [n.id, n.x, n.y, n.width, n.height]),
        layoutB.nodes.map((n) => [n.id, n.x, n.y, n.width, n.height]),
        `ego layout determinism failed for ${work.id} depth=${depth}`
      );

      assertNoNodeOverlap(layoutA.nodes, `ego(${work.id}, d=${depth})`);
      assertNodesInBounds(layoutA, `ego(${work.id}, d=${depth})`);
    }
  }
});

runTest('buildEditionLayout produces deterministic arch with classical numerals, placeBadges, and separated multi-edges', () => {
  for (const edition of bundle.editions) {
    const edGraph = index.getEditionGraph(edition.id);
    const layoutA = Graph.buildEditionLayout(edGraph, index.taxonomyMaps, {
      placesById: index.placesById
    });
    const layoutB = Graph.buildEditionLayout(edGraph, index.taxonomyMaps, {
      placesById: index.placesById
    });

    assert.strictEqual(layoutA.mode, 'edition');
    assert.strictEqual(layoutA.width, 760);
    assert.strictEqual(layoutA.height, 310);
    assert.strictEqual(layoutA.nodes.length, edition.orderedWorkIds.length);
    assert.strictEqual(layoutA.nodes[0].orderNumeral, '一');
    assert.strictEqual(layoutA.nodes[1].orderNumeral, '二');
    assert.ok(Array.isArray(layoutA.placeBadges));

    assert.deepStrictEqual(
      layoutA.nodes.map((n) => [n.id, n.x, n.y]),
      layoutB.nodes.map((n) => [n.id, n.x, n.y])
    );

    assertNoNodeOverlap(layoutA.nodes, `edition(${edition.id})`);
    assertNodesInBounds(layoutA, `edition(${edition.id})`);
  }

  // Verify duplicate-target multi-edges (w_liuguolun -> w_guoqinlun) route along distinct bezier control points
  const xingwangLayout = Graph.buildEditionLayout(
    index.getEditionGraph('ed_xingwang'),
    index.taxonomyMaps
  );
  const pairEdges = xingwangLayout.edges.filter(
    (e) => e.fromWorkId === 'w_liuguolun' && e.toWorkId === 'w_guoqinlun'
  );
  assert.strictEqual(pairEdges.length, 2);
  assert.notStrictEqual(pairEdges[0].path, pairEdges[1].path);
});

runTest('buildDualConstellationLayout produces deterministic 2-row non-overlapping constellation for a <=12-work subset', () => {
  const subsetWorks = bundle.works.slice(0, 10);
  const subsetIds = new Set(subsetWorks.map((w) => w.id));
  const subsetRelations = bundle.relations.filter(
    (r) => subsetIds.has(r.fromWorkId) && subsetIds.has(r.toWorkId)
  );
  const subsetIndex = Schema.buildCorpusIndex({
    taxonomy: bundle.taxonomy,
    anthologies: bundle.anthologies,
    editions: bundle.editions,
    places: bundle.places,
    works: subsetWorks,
    relations: subsetRelations
  });

  const layoutA = Graph.buildDualConstellationLayout(subsetIndex, subsetIndex.taxonomyMaps, {
    relations: subsetRelations
  });
  const layoutB = Graph.buildDualConstellationLayout(subsetIndex, subsetIndex.taxonomyMaps, {
    relations: subsetRelations
  });

  assert.strictEqual(layoutA.mode, 'full');
  assert.strictEqual(layoutA.width, 760);
  assert.strictEqual(layoutA.height, 330);
  assert.strictEqual(layoutA.nodes.length, subsetWorks.length);
  assert.strictEqual(layoutA.edges.length, subsetRelations.length);
  assert.deepStrictEqual(
    layoutA.lanes.map((l) => l.label),
    ['迁客与山水脉络', '兴亡史鉴脉络']
  );

  assert.deepStrictEqual(
    layoutA.nodes.map((n) => [n.id, n.row, n.x, n.y]),
    layoutB.nodes.map((n) => [n.id, n.row, n.x, n.y])
  );

  assertNoNodeOverlap(layoutA.nodes, 'dualConstellation(subset10)');
  assertNodesInBounds(layoutA, 'dualConstellation(subset10)');
});

runTest('renderGraphSvg escapes XSS payloads, emits zero hover handlers, enforces z-order, and respects focusActiveOnly', () => {
  const xssLayout = {
    mode: 'edition',
    width: 760,
    height: 310,
    spinePath: 'M 100 150 L 300 150 L 500 150',
    nodes: [
      {
        id: 'w_1" onerror="alert(1)',
        orderNumeral: '一',
        x: 100,
        y: 150,
        width: 100,
        height: 44,
        shortTitle: '<script>alert(1)</script>',
        subtitle: '<img src=x onerror=alert(1)>',
        placeBadge: { nodeId: 'w_1" onerror="alert(1)', placeId: 'p1', label: '" onload="bad()', x: 100, y: 186, width: 62, height: 17 }
      },
      {
        id: 'w_2',
        orderNumeral: '二',
        x: 300,
        y: 150,
        width: 100,
        height: 44,
        shortTitle: '正篇',
        subtitle: '宋 · 欧阳修',
        placeBadge: null
      },
      {
        id: 'w_3',
        orderNumeral: '三',
        x: 500,
        y: 150,
        width: 100,
        height: 44,
        shortTitle: '末篇',
        subtitle: '宋 · 苏轼',
        placeBadge: null
      }
    ],
    edges: [
      {
        key: 'w_1" onerror="alert(1)::w_2::responds_to',
        fromWorkId: 'w_1" onerror="alert(1)',
        toWorkId: 'w_2',
        kind: 'responds_to',
        color: '#9E3B33',
        evidence: 'pinned',
        path: 'M 110 120 Q 200 80 290 120'
      },
      {
        key: 'w_2::w_3::same_event',
        fromWorkId: 'w_2',
        toWorkId: 'w_3',
        kind: 'same_event',
        color: '#8B6B35',
        evidence: 'non-incident',
        path: 'M 310 120 Q 400 80 490 120'
      },
      {
        key: 'w_1" onerror="alert(1)::w_3::echoes_motif',
        fromWorkId: 'w_1" onerror="alert(1)',
        toWorkId: 'w_3',
        kind: 'echoes_motif',
        color: '#2E5B6B',
        evidence: 'incident',
        path: 'M 110 180 Q 300 260 490 180'
      }
    ]
  };

  const svg = Graph.renderGraphSvg(xssLayout, {
    activeWorkId: 'w_1" onerror="alert(1)',
    pinnedEdgeKey: 'w_1" onerror="alert(1)::w_2::responds_to',
    taxonomyMaps: index.taxonomyMaps,
    markerPrefix: 'test'
  });

  // XSS payloads must be escaped cleanly (no injected tags or attribute breakouts)
  assert.strictEqual(svg.includes('<script'), false, 'raw <script> leaked into SVG');
  assert.strictEqual(svg.includes('<img'), false, 'raw <img> leaked into SVG');
  const openTags = svg.match(/<[^>]+>/g) || [];
  for (const tag of openTags) {
    const tagWithoutAttrValues = tag.replace(/"[^"]*"/g, '""');
    assert.strictEqual(
      /\bon[a-z]+\s*=/i.test(tagWithoutAttrValues),
      false,
      `raw event handler attribute leaked into SVG tag: ${tag}`
    );
  }
  assert.ok(svg.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(svg.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(svg.includes('&quot; onload=&quot;bad()'));
  assert.ok(svg.includes('data-node-id="w_1&quot; onerror=&quot;alert(1)"'));

  // Zero mouseover/mouseenter/onclick inline handlers
  assert.strictEqual(/onmouse(over|enter|out|leave|move)\s*=/i.test(svg), false, 'forbidden mouse hover handler in SVG');
  assert.strictEqual(/onclick\s*=/i.test(svg), false, 'forbidden inline onclick handler in SVG');

  // Z-order: dimmed non-incident edge rendered BEFORE incident edge, which is BEFORE pinned edge
  const idxDimmed = svg.indexOf('data-edge-key="w_2::w_3::same_event"');
  const idxIncident = svg.indexOf('data-edge-key="w_1&quot; onerror=&quot;alert(1)::w_3::echoes_motif"');
  const idxPinned = svg.indexOf('data-edge-key="w_1&quot; onerror=&quot;alert(1)::w_2::responds_to"');
  assert.ok(idxDimmed > 0 && idxIncident > 0 && idxPinned > 0, 'all 3 edges must be present');
  assert.ok(idxDimmed < idxIncident, 'dimmed edge must render before incident edge');
  assert.ok(idxIncident < idxPinned, 'incident edge must render before pinned edge');

  // Verify dimmed opacity 0.22, pinned stroke-width 2.6, halo, hit path stroke-width 14, and node data-node-id
  assert.ok(svg.includes('stroke-opacity="0.22"'));
  assert.ok(svg.includes('stroke-width="2.6"'));
  assert.ok(svg.includes('class="edge-halo"'));
  assert.ok(svg.includes('class="graph-edge-hit"') && svg.includes('stroke-width="14"'));
  assert.ok(svg.includes('data-node-id="w_2"'));
  assert.ok(svg.includes('data-node-id="w_3"'));

  // focusActiveOnly hides non-incident edges cleanly
  const focusedSvg = Graph.renderGraphSvg(xssLayout, {
    activeWorkId: 'w_1" onerror="alert(1)',
    pinnedEdgeKey: 'w_1" onerror="alert(1)::w_2::responds_to',
    focusActiveOnly: true,
    taxonomyMaps: index.taxonomyMaps,
    markerPrefix: 'test'
  });
  assert.strictEqual(focusedSvg.includes('w_2::w_3::same_event'), false, 'non-incident edge should be hidden when focusActiveOnly=true');
  assert.ok(focusedSvg.includes('w_1&quot; onerror=&quot;alert(1)::w_2::responds_to'));
  assert.ok(focusedSvg.includes('w_1&quot; onerror=&quot;alert(1)::w_3::echoes_motif'));
});

runTest('buildFocusedConstellationLayout enforces <=11 nodes cap, deterministic non-overlapping boxes, placeBadges, XSS safety, and zero hover/inline-style', () => {
  // 1) All real works at 2-hop ego with maxNodes=11
  for (const work of bundle.works) {
    const ego2 = index.getEgoGraph(work.id, { depth: 2, maxNodes: 11 });
    const layoutA = Graph.buildFocusedConstellationLayout(ego2, index.taxonomyMaps, {
      placesById: index.placesById
    });
    const layoutB = Graph.buildFocusedConstellationLayout(ego2, index.taxonomyMaps, {
      placesById: index.placesById
    });

    assert.strictEqual(layoutA.mode, 'focused');
    assert.strictEqual(layoutA.width, 760);
    assert.strictEqual(layoutA.height, 330);
    assert.strictEqual(layoutA.centerId, work.id);
    assert.ok(layoutA.nodes.length <= 11, `focused constellation exceeded 11 nodes for ${work.id}`);
    assert.ok(Array.isArray(layoutA.placeBadges));

    assert.deepStrictEqual(
      layoutA.nodes.map((n) => [n.id, n.hop, n.x, n.y, n.width, n.height]),
      layoutB.nodes.map((n) => [n.id, n.hop, n.x, n.y, n.width, n.height]),
      `focused constellation determinism failed for ${work.id}`
    );

    assertNoNodeOverlap(layoutA.nodes, `focused(${work.id})`);
    assertNodesInBounds(layoutA, `focused(${work.id})`);
  }

  // 2) Synthetic oversized 19-node 2-hop graph (1 center + 6 hop-1 + 12 hop-2) must cap cleanly at 11 nodes
  const synthNodes = [
    {
      id: 'w_center" onclick="evil()',
      hop: 0,
      work: {
        id: 'w_center" onclick="evil()',
        title: '<script>x()</script>',
        author: '欧阳修',
        dynastyId: 'song',
        yearApprox: 1046,
        placeIds: ['place_zuiwengting']
      }
    }
  ];
  const synthEdges = [];
  for (let i = 1; i <= 6; i += 1) {
    const id = `w_h1_${i}`;
    synthNodes.push({
      id,
      hop: 1,
      work: {
        id,
        title: `一跳名篇第${i}首`,
        author: `作者${i}`,
        dynastyId: i % 2 === 0 ? 'tang' : 'song',
        yearApprox: 800 + i * 40,
        placeIds: i % 2 === 0 ? ['place_yueyanglou'] : []
      }
    });
    synthEdges.push({
      fromWorkId: 'w_center" onclick="evil()',
      toWorkId: id,
      kind: 'responds_to',
      evidence: `直连证据${i}`
    });
  }
  // Add duplicate pair edge to verify bezier separation
  synthEdges.push({
    fromWorkId: 'w_center" onclick="evil()',
    toWorkId: 'w_h1_1',
    kind: 'echoes_motif',
    evidence: '双边重连测试'
  });
  for (let j = 1; j <= 12; j += 1) {
    const id = `w_h2_${j}`;
    synthNodes.push({
      id,
      hop: 2,
      work: {
        id,
        title: `二跳延伸第${j}篇`,
        author: `远客${j}`,
        dynastyId: 'han',
        yearApprox: 100 + j * 30,
        placeIds: j === 1 ? ['place_chibi'] : []
      }
    });
    synthEdges.push({
      fromWorkId: `w_h1_${((j - 1) % 6) + 1}`,
      toWorkId: id,
      kind: 'genre_lineage',
      evidence: `二跳证据${j}`
    });
  }

  const capped = Graph.buildFocusedConstellationLayout(
    { centerId: 'w_center" onclick="evil()', nodes: synthNodes, edges: synthEdges },
    index.taxonomyMaps,
    { placesById: index.placesById }
  );

  assert.strictEqual(capped.nodes.length, 11, 'must cap oversized 2-hop ego graph at 11 nodes');
  assert.strictEqual(capped.truncated, true);
  assert.ok(capped.placeBadges.length >= 2, 'must emit placeBadges for works with places');
  assertNoNodeOverlap(capped.nodes, 'focused(synthetic19->11)');
  assertNodesInBounds(capped, 'focused(synthetic19->11)');

  const multiPair = capped.edges.filter(
    (e) => e.fromWorkId === 'w_center" onclick="evil()' && e.toWorkId === 'w_h1_1'
  );
  assert.strictEqual(multiPair.length, 2);
  assert.notStrictEqual(multiPair[0].path, multiPair[1].path, 'multi-edges must separate cleanly');

  const svg = Graph.renderGraphSvg(capped, {
    activeWorkId: 'w_center" onclick="evil()',
    pinnedEdgeKey: multiPair[0].key,
    taxonomyMaps: index.taxonomyMaps,
    markerPrefix: 'focused_test'
  });
  assert.strictEqual(svg.includes('<script'), false, 'raw <script> leaked in focused SVG');
  assert.strictEqual(/onmouse(over|enter|out|leave|move)\s*=/i.test(svg), false, 'forbidden hover handler in focused SVG');
  assert.strictEqual(/\bstyle\s*=/i.test(svg), false, 'forbidden inline style attribute in focused SVG');
  const openTags = svg.match(/<[^>]+>/g) || [];
  for (const tag of openTags) {
    const stripped = tag.replace(/"[^"]*"/g, '""');
    assert.strictEqual(/\bon[a-z]+\s*=/i.test(stripped), false, `raw event handler leaked in focused SVG tag: ${tag}`);
  }
});

runTest('buildEditionLayout handles 7-node and 8-node editions cleanly with zero node box overlap', () => {
  const baseWorks = bundle.works;
  for (const size of [7, 8]) {
    const selected = baseWorks.slice(0, size);
    const nodes = selected.map((w, idx) => ({ id: w.id, order: idx + 1, work: w }));
    const idSet = new Set(selected.map((w) => w.id));
    const edges = bundle.relations.filter((r) => idSet.has(r.fromWorkId) && idSet.has(r.toWorkId));

    const edGraph = {
      edition: { id: `ed_synth_${size}`, title: `合成${size}篇选辑` },
      nodes,
      edges
    };

    const layoutA = Graph.buildEditionLayout(edGraph, index.taxonomyMaps, {
      width: 760,
      height: 310,
      placesById: index.placesById
    });
    const layoutB = Graph.buildEditionLayout(edGraph, index.taxonomyMaps, {
      width: 760,
      height: 310,
      placesById: index.placesById
    });

    assert.strictEqual(layoutA.mode, 'edition');
    assert.strictEqual(layoutA.nodes.length, size);
    assert.strictEqual(layoutA.nodes[0].orderNumeral, '一');
    assert.strictEqual(layoutA.nodes[size - 1].orderNumeral, Graph.CN_NUMERALS[size - 1]);
    assert.deepStrictEqual(
      layoutA.nodes.map((n) => [n.id, n.x, n.y, n.width, n.height]),
      layoutB.nodes.map((n) => [n.id, n.x, n.y, n.width, n.height])
    );

    assertNoNodeOverlap(layoutA.nodes, `edition(size=${size})`);
    assertNodesInBounds(layoutA, `edition(size=${size})`);

    const svg = Graph.renderGraphSvg(layoutA, {
      activeWorkId: selected[0].id,
      pinnedEdgeKey: edges[0] ? Graph.edgeKey(edges[0]) : '',
      taxonomyMaps: index.taxonomyMaps,
      markerPrefix: `ed${size}`
    });
    assert.strictEqual(/onmouse(over|enter|out|leave|move)\s*=/i.test(svg), false);
    assert.strictEqual(/\bstyle\s*=/i.test(svg), false);
  }
});

console.log('ALL GRAPH TESTS PASSED');
