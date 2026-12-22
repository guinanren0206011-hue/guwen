'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  validateTaxonomy,
  validateCorpus,
  buildCorpusIndex,
  escapeHtml
} = require('../../js/guwen/schema.js');
const { validateCorpusDir, MAX_MEDIA_BYTES } = require('./validate_corpus.js');

const REPO_ROOT = path.resolve(__dirname, '../..');
const REAL_TAXONOMY = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, 'data', 'taxonomy.json'), 'utf8')
);

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function makeValidBundle() {
  return {
    taxonomy: clone(REAL_TAXONOMY),
    places: [
      {
        id: 'yueyang_tower',
        name: '岳阳楼',
        modernName: '湖南岳阳',
        coords: [113.095, 29.383],
        media: {
          path: 'assets/places/yueyang_tower.webp',
          kind: 'painting',
          caption: '夏永《岳阳楼图》页',
          author: '夏永',
          sourceUrl: 'https://www.dpm.org.cn/collection/paint/234567.html',
          license: 'Public Domain'
        }
      },
      {
        id: 'chibi_huangzhou',
        name: '黄州赤壁',
        modernName: '湖北黄冈',
        coords: [114.872, 30.453],
        media: {
          path: 'assets/places/chibi_huangzhou.webp',
          kind: 'scenic',
          caption: '东坡赤壁临江矶头',
          author: 'Wikimedia Commons Contributor',
          sourceUrl: 'https://commons.wikimedia.org/wiki/File:Dongpo_Chibi.jpg',
          license: 'CC BY-SA 4.0'
        }
      }
    ],
    works: [
      {
        id: 'yueyanglou_ji',
        title: '岳阳楼记',
        author: '范仲淹',
        dynastyId: 'song',
        genreId: 'ji',
        purposeIds: ['jiejing_shuhuai', 'zhuju_zishi'],
        topicIds: ['youle_jishi', 'bianzhe_xinjing'],
        difficultyId: 'intro',
        lengthBandId: 'medium',
        placeIds: ['yueyang_tower'],
        yearLabel: '北宋庆历六年（1046）',
        yearApprox: 1046,
        charCount: 368,
        curriculumTag: '初中必背',
        editorNote: '以楼记发端而转入士大夫忧乐观，确立宋代亭台记议论化典范。',
        skeleton: [
          '交代滕子京重修岳阳楼缘起',
          '总写洞庭湖吞吐气象',
          '分写阴雨迁客与晴明登楼二境',
          '由古仁人之心点出先忧后乐旨归'
        ],
        famousQuotes: [
          { text: '先天下之忧而忧，后天下之乐而乐', paragraphIndex: 1 }
        ],
        paragraphs: [
          {
            segments: [
              { type: 'text', content: '庆历四年春，滕子京' },
              { type: 'gloss', content: '谪守', note: '因罪降职外放为地方长官。' },
              { type: 'text', content: '巴陵郡。' }
            ],
            translation: '庆历四年春天，滕子京被贬官到巴陵郡担任太守。'
          },
          {
            segments: [
              { type: 'text', content: '先天下之忧而忧，后天下之乐而乐。' }
            ],
            translation: '在天下人忧愁之前先忧愁，在天下人享乐之后才享乐。'
          }
        ]
      },
      {
        id: 'chibi_fu',
        title: '前赤壁赋',
        author: '苏轼',
        dynastyId: 'song',
        genreId: 'fu',
        purposeIds: ['jiejing_shuhuai', 'zhuju_zishi'],
        topicIds: ['shengsi_yuzhou', 'bianzhe_xinjing'],
        difficultyId: 'intermediate',
        lengthBandId: 'long',
        placeIds: ['chibi_huangzhou'],
        yearLabel: '北宋元丰五年（1082）',
        yearApprox: 1082,
        charCount: 622,
        curriculumTag: '高中必修',
        editorNote: '以主客问答化解谪居悲凉，借水月变与不变展开宇宙观照。',
        skeleton: [
          '秋夜泛舟赤壁，清风明月起兴',
          '扣舷而歌，引出客吹洞箫之悲',
          '苏子以水月哲理释怀物我之辨'
        ],
        famousQuotes: [
          { text: '寄蜉蝣于天地，渺沧海之一粟', paragraphIndex: 0 }
        ],
        paragraphs: [
          {
            segments: [
              { type: 'text', content: '寄' },
              { type: 'gloss', content: '蜉蝣', note: '朝生暮死的昆虫，喻生命短暂。' },
              { type: 'text', content: '于天地，渺沧海之一粟。' }
            ],
            translation: '像蜉蝣一样寄生在天地之间，渺小得如同大海里的一粒粟米。'
          }
        ]
      },
      {
        id: 'zuixiang_ji',
        title: '醉翁亭记',
        author: '欧阳修',
        dynastyId: 'song',
        genreId: 'ji',
        purposeIds: ['zhuju_zishi', 'shanshui_youji'],
        topicIds: ['youle_jishi', 'shanshui_zaohua'],
        difficultyId: 'intro',
        lengthBandId: 'medium',
        placeIds: ['yueyang_tower'],
        yearLabel: '北宋庆历六年（1046）',
        yearApprox: 1045,
        charCount: 402,
        curriculumTag: '初中必背',
        editorNote: '以二十一“也”字层层剥笋，将贬谪滁州之苦化为与民同乐之趣。',
        skeleton: [
          '由琅琊山渐次收束至醉翁亭',
          '铺写山间朝暮与四时之景',
          '写滁人出游与太守宴饮之乐'
        ],
        famousQuotes: [
          { text: '醉翁之意不在酒，在乎山水之间也', paragraphIndex: 0 }
        ],
        paragraphs: [
          {
            segments: [
              { type: 'text', content: '醉翁之意不在酒，在乎山水之间也。' }
            ],
            translation: '醉翁的情趣不在于喝酒，而在于山水之间。'
          }
        ]
      },
      {
        id: 'abanggong_fu',
        title: '阿房宫赋',
        author: '杜牧',
        dynastyId: 'tang',
        genreId: 'fu',
        purposeIds: ['fengyu_quanjian', 'shilun_jianjie'],
        topicIds: ['xingwang_de_shi', 'minxin_shemi'],
        difficultyId: 'advanced',
        lengthBandId: 'long',
        placeIds: [],
        yearLabel: '唐宝历元年（825）',
        yearApprox: 825,
        charCount: 680,
        curriculumTag: '高中选修',
        editorNote: '铺陈阿房宫之极盛与瞬灭，讽谏晚唐君主勿蹈秦人覆辙。',
        skeleton: [
          '极写阿房宫殿宇恢宏与珍宝奢靡',
          '揭露横征暴敛致民心尽失',
          '以秦亡作结，警示后人莫令后人复哀'
        ],
        famousQuotes: [],
        paragraphs: [
          {
            segments: [
              { type: 'text', content: '灭六国者六国也，非秦也；族秦者秦也，非天下也。' }
            ],
            translation: '灭亡六国的是六国自己，而不是秦国；灭绝秦朝的是秦朝自己，而不是天下百姓。'
          }
        ]
      }
    ],
    anthologies: [
      {
        id: 'guwen_guanzhi',
        title: '古文观止',
        volumes: [
          {
            id: 'vol_09',
            title: '卷九·宋文',
            workIds: ['yueyanglou_ji', 'zuixiang_ji', 'chibi_fu']
          },
          {
            id: 'vol_08',
            title: '卷八·唐文',
            workIds: ['abanggong_fu']
          }
        ]
      }
    ],
    editions: [
      {
        id: 'song_bianzhe',
        title: '北宋贬谪三记赋',
        orderedWorkIds: ['zuixiang_ji', 'yueyanglou_ji', 'chibi_fu']
      }
    ],
    relations: [
      {
        fromWorkId: 'yueyanglou_ji',
        toWorkId: 'zuixiang_ji',
        kind: 'echoes_motif',
        evidence: '同作于庆历贬谪期，皆以亭台记写士人忧乐。'
      },
      {
        fromWorkId: 'chibi_fu',
        toWorkId: 'yueyanglou_ji',
        kind: 'responds_to',
        evidence: '由忧乐济世转向物我齐观的谪居安顿。'
      },
      {
        fromWorkId: 'chibi_fu',
        toWorkId: 'abanggong_fu',
        kind: 'genre_lineage',
        evidence: '承晚唐律赋向宋代散文化文赋演进之脉。'
      }
    ]
  };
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

runTest('real data/taxonomy.json passes validateTaxonomy with complete vocabularies', () => {
  const res = validateTaxonomy(REAL_TAXONOMY);
  assert.strictEqual(res.ok, true, res.errors.join('; '));
  assert.strictEqual(REAL_TAXONOMY.dynasties.length, 6);
  assert.strictEqual(REAL_TAXONOMY.genres.length, 11);
  assert.strictEqual(REAL_TAXONOMY.purposes.length, 9);
  assert.strictEqual(REAL_TAXONOMY.topics.length, 8);
  assert.strictEqual(REAL_TAXONOMY.relationKinds.length, 5);
  assert.strictEqual(REAL_TAXONOMY.difficulties.length, 3);
  assert.strictEqual(REAL_TAXONOMY.lengthBands.length, 3);
  assert.strictEqual(REAL_TAXONOMY.placeMediaKinds.length, 3);
});

runTest('valid minimal corpus passes validateCorpus and buildCorpusIndex queries work', () => {
  const bundle = makeValidBundle();
  const res = validateCorpus(bundle);
  assert.strictEqual(res.ok, true, res.errors.join('; '));
  assert.strictEqual(res.stats.works, 4);
  assert.strictEqual(res.stats.places, 2);
  assert.strictEqual(res.stats.relations, 3);

  const index = buildCorpusIndex(bundle);
  assert.strictEqual(index.worksById.yueyanglou_ji.author, '范仲淹');
  assert.strictEqual(index.placesById.yueyang_tower.name, '岳阳楼');
  assert.strictEqual(index.editionsById.song_bianzhe.orderedWorkIds.length, 3);
  assert.strictEqual(index.taxonomyMaps.relationKinds.responds_to.label, '呼应辩驳');

  const songJi = index.filterWorks({ dynastyId: 'song', genreId: 'ji' });
  assert.deepStrictEqual(songJi.map((w) => w.id), ['yueyanglou_ji', 'zuixiang_ji']);

  const editionFiltered = index.filterWorks({ editionId: 'song_bianzhe', topicId: 'youle_jishi' });
  assert.deepStrictEqual(editionFiltered.map((w) => w.id), ['zuixiang_ji', 'yueyanglou_ji']);

  const placeAndPurpose = index.filterWorks({
    placeId: 'chibi_huangzhou',
    purposeId: 'zhuju_zishi',
    difficultyId: 'intermediate',
    lengthBandId: 'long',
    author: '苏轼'
  });
  assert.deepStrictEqual(placeAndPurpose.map((w) => w.id), ['chibi_fu']);

  const quoteSearch = index.filterWorks({ query: '蜉蝣' });
  assert.deepStrictEqual(quoteSearch.map((w) => w.id), ['chibi_fu']);

  const bodySearch = index.filterWorks({ query: '族秦者秦也' });
  assert.deepStrictEqual(bodySearch.map((w) => w.id), ['abanggong_fu']);

  assert.deepStrictEqual(index.filterWorks({ editionId: 'missing' }), []);

  const ego1 = index.getEgoGraph('yueyanglou_ji', { depth: 1 });
  assert.strictEqual(ego1.centerId, 'yueyanglou_ji');
  assert.deepStrictEqual(ego1.nodes.map((n) => n.id).sort(), ['chibi_fu', 'yueyanglou_ji', 'zuixiang_ji']);
  assert.strictEqual(ego1.edges.length, 2);

  const ego2 = index.getEgoGraph('yueyanglou_ji', { depth: 2 });
  assert.deepStrictEqual(
    ego2.nodes.map((n) => n.id).sort(),
    ['abanggong_fu', 'chibi_fu', 'yueyanglou_ji', 'zuixiang_ji']
  );
  assert.strictEqual(ego2.edges.length, 3);

  const egoCapped = index.getEgoGraph('yueyanglou_ji', { depth: 2, maxNodes: 2 });
  assert.strictEqual(egoCapped.nodes.length, 2);

  const egoMissing = index.getEgoGraph('nonexistent');
  assert.deepStrictEqual(egoMissing.nodes, []);
  assert.deepStrictEqual(egoMissing.edges, []);

  const edGraph = index.getEditionGraph('song_bianzhe');
  assert.deepStrictEqual(edGraph.nodes.map((n) => n.id), ['zuixiang_ji', 'yueyanglou_ji', 'chibi_fu']);
  assert.strictEqual(edGraph.edges.length, 2);
  assert.strictEqual(index.getEditionGraph('missing').edition, null);

  const placeWorks = index.getPlaceWithWorks('yueyang_tower');
  assert.strictEqual(placeWorks.place.id, 'yueyang_tower');
  assert.deepStrictEqual(placeWorks.works.map((w) => w.id), ['zuixiang_ji', 'yueyanglou_ji']);
  assert.strictEqual(index.getPlaceWithWorks('missing').place, null);
});

runTest('rejects out-of-vocabulary taxonomy tags and empty purposeIds/topicIds', () => {
  const bundle = makeValidBundle();
  bundle.works[0].dynastyId = 'qing';
  bundle.works[0].genreId = 'ci';
  bundle.works[0].purposeIds = ['unknown_purpose'];
  bundle.works[0].topicIds = [];
  bundle.works[0].difficultyId = 'expert';
  bundle.works[0].lengthBandId = 'epic';
  bundle.relations[0].kind = 'similar_vibe';
  bundle.places[0].media.kind = 'photo';

  const res = validateCorpus(bundle);
  assert.strictEqual(res.ok, false);
  const joined = res.errors.join('\n');
  assert.match(joined, /dynastyId/);
  assert.match(joined, /genreId/);
  assert.match(joined, /purposeIds/);
  assert.match(joined, /topicIds/);
  assert.match(joined, /difficultyId/);
  assert.match(joined, /lengthBandId/);
  assert.match(joined, /relations\[0\]\.kind/);
  assert.match(joined, /media\.kind/);
});

runTest('rejects dangling foreign keys across works, anthologies, editions, and relations', () => {
  const bundle = makeValidBundle();
  bundle.works[0].placeIds = ['ghost_place'];
  bundle.anthologies[0].volumes[0].workIds.push('ghost_work_anth');
  bundle.editions[0].orderedWorkIds.push('ghost_work_ed');
  bundle.relations[0].toWorkId = 'ghost_work_rel';

  const res = validateCorpus(bundle);
  assert.strictEqual(res.ok, false);
  const joined = res.errors.join('\n');
  assert.match(joined, /ghost_place/);
  assert.match(joined, /ghost_work_anth/);
  assert.match(joined, /ghost_work_ed/);
  assert.match(joined, /ghost_work_rel/);
});

runTest('rejects self-loop, missing/overlong evidence, and duplicate edges while allowing exact 30-char evidence', () => {
  const exact30 = '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十';
  assert.strictEqual(exact30.length, 30);

  const okBundle = makeValidBundle();
  okBundle.relations[0].evidence = exact30;
  assert.strictEqual(validateCorpus(okBundle).ok, true);

  const badBundle = makeValidBundle();
  badBundle.relations.push({
    fromWorkId: 'chibi_fu',
    toWorkId: 'chibi_fu',
    kind: 'echoes_motif',
    evidence: '自环测试'
  });
  badBundle.relations.push({
    fromWorkId: 'zuixiang_ji',
    toWorkId: 'abanggong_fu',
    kind: 'same_event',
    evidence: '   '
  });
  badBundle.relations.push({
    fromWorkId: 'abanggong_fu',
    toWorkId: 'zuixiang_ji',
    kind: 'same_event',
    evidence: `${exact30}超`
  });
  badBundle.relations.push(clone(badBundle.relations[0]));

  const res = validateCorpus(badBundle);
  assert.strictEqual(res.ok, false);
  const joined = res.errors.join('\n');
  assert.match(joined, /self-loop/);
  assert.match(joined, /evidence must be a non-empty/);
  assert.match(joined, /exceeds 30 characters/);
  assert.match(joined, /duplicate edge/);
});

runTest('rejects external hotlinks, non-webp, traversal paths, and missing media provenance', () => {
  const bundle = makeValidBundle();
  bundle.places[0].media.path = 'https://example.com/yueyang.webp';
  bundle.places[0].media.author = '';
  bundle.places[0].media.license = '';
  bundle.places[1].media.path = 'assets/places/../secret.webp';
  bundle.places.push({
    id: 'bad_ext',
    name: '测试地',
    media: {
      path: 'assets/places/test.jpg',
      kind: 'scenic',
      caption: '图注',
      author: '作者',
      sourceUrl: 'https://example.com',
      license: 'CC0'
    }
  });

  const res = validateCorpus(bundle);
  assert.strictEqual(res.ok, false);
  const joined = res.errors.join('\n');
  assert.match(joined, /external hotlink/);
  assert.match(joined, /without traversal/);
  assert.match(joined, /end with "\.webp"/);
  assert.match(joined, /media\.author/);
  assert.match(joined, /media\.license/);
});

runTest('rejects missing gloss.note, out-of-bounds famousQuotes.paragraphIndex, and malformed 3-layer fields', () => {
  const bundle = makeValidBundle();
  bundle.works[0].paragraphs[0].segments[1].note = '   ';
  bundle.works[0].famousQuotes.push({ text: '越界名句', paragraphIndex: 5 });
  bundle.works[0].famousQuotes.push({ text: '负索引名句', paragraphIndex: -1 });
  bundle.works[1].skeleton = ['只有两条', '不够三条'];
  bundle.works[2].editorNote = '';
  bundle.works[3].charCount = 0;

  const res = validateCorpus(bundle);
  assert.strictEqual(res.ok, false);
  const joined = res.errors.join('\n');
  assert.match(joined, /note must be a non-empty string for gloss/);
  assert.match(joined, /paragraphIndex \(5\) is out of bounds/);
  assert.match(joined, /paragraphIndex \(-1\) is out of bounds/);
  assert.match(joined, /skeleton must be an array of 3 to 6/);
  assert.match(joined, /editorNote/);
  assert.match(joined, /charCount/);
});

runTest('escapeHtml neutralizes XSS payloads and handles nullish values', () => {
  const payload = `<script>alert("xss&'test'")</script>`;
  assert.strictEqual(
    escapeHtml(payload),
    '&lt;script&gt;alert(&quot;xss&amp;&#39;test&#39;&quot;)&lt;/script&gt;'
  );
  assert.strictEqual(escapeHtml(null), '');
  assert.strictEqual(escapeHtml(undefined), '');
});

runTest('validateCorpusDir checks disk presence and 150 KB cap for place media', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'guwen-test-'));
  try {
    const dataDir = path.join(tmpRoot, 'data');
    const mediaDir = path.join(tmpRoot, 'assets', 'places');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(mediaDir, { recursive: true });

    const bundle = makeValidBundle();
    fs.writeFileSync(path.join(dataDir, 'taxonomy.json'), JSON.stringify(bundle.taxonomy), 'utf8');
    fs.writeFileSync(path.join(dataDir, 'anthologies.json'), JSON.stringify(bundle.anthologies), 'utf8');
    fs.writeFileSync(path.join(dataDir, 'editions.json'), JSON.stringify(bundle.editions), 'utf8');
    fs.writeFileSync(path.join(dataDir, 'places_sample.json'), JSON.stringify(bundle.places), 'utf8');
    fs.writeFileSync(path.join(dataDir, 'works_sample.json'), JSON.stringify(bundle.works), 'utf8');
    fs.writeFileSync(path.join(dataDir, 'relations_sample.json'), JSON.stringify(bundle.relations), 'utf8');

    const missingMedia = validateCorpusDir({ dataDir, repoRoot: tmpRoot });
    assert.strictEqual(missingMedia.ok, false);
    assert.match(missingMedia.errors.join('\n'), /file not found on disk/);

    fs.writeFileSync(path.join(mediaDir, 'yueyang_tower.webp'), Buffer.alloc(1024, 1));
    fs.writeFileSync(path.join(mediaDir, 'chibi_huangzhou.webp'), Buffer.alloc(MAX_MEDIA_BYTES, 2));
    const exactPass = validateCorpusDir({ dataDir, repoRoot: tmpRoot });
    assert.strictEqual(exactPass.ok, true, exactPass.errors.join('; '));
    assert.strictEqual(exactPass.mediaChecked, 2);

    fs.writeFileSync(path.join(mediaDir, 'chibi_huangzhou.webp'), Buffer.alloc(MAX_MEDIA_BYTES + 1, 2));
    const oversizeFail = validateCorpusDir({ dataDir, repoRoot: tmpRoot });
    assert.strictEqual(oversizeFail.ok, false);
    assert.match(oversizeFail.errors.join('\n'), /exceeds 153600 bytes/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

runTest('validates full and partial work.critique objects cleanly', () => {
  const bundle = makeValidBundle();
  bundle.works[0].critique = {
    wuOriginal: '范文正公以天下为己任，记楼而直写先忧后乐，气象阔大。',
    thesis: '全文以“览物之情，得无异乎”为枢纽，破迁客悲喜而立古仁人忧乐主脑。',
    moves: [
      {
        paragraphRange: [0, 0],
        technique: '叙事起兴',
        analysis: '先叙滕子京重修岳阳楼缘起，以简洁叙事蓄势伏脉。'
      },
      {
        paragraphRange: [1, 1],
        technique: '卒章显志',
        analysis: '直出先天下之忧而忧、后天下之乐而乐，收束全篇并升华主旨。'
      }
    ],
    genreCraft: '破传统亭台记只叙兴建游观之常格，以骈散兼行铸就议论化记体典范。',
    classicalRefs: [
      {
        critic: '尹洙',
        source: '与范仲淹书评',
        point: '盛赞此记以传奇笔法出议论，开宋文新境。'
      }
    ],
    frontierLens: '可结合庆历新政受挫后的政治语境，考察士大夫公共伦理的文体建构。',
    furtherReading: '参读欧阳修《醉翁亭记》、苏辙《黄州快哉亭记》互校北宋亭台记传统。'
  };
  bundle.works[1].critique = {
    wuOriginal: '以主客问答破贬谪郁结，水月之喻曲尽理趣。'
  };

  const res = validateCorpus(bundle);
  assert.strictEqual(res.ok, true, res.errors.join('; '));
});

runTest('rejects malformed work.critique fields, out-of-bounds moves, invalid technique, and bad classicalRefs', () => {
  const bundle = makeValidBundle();
  bundle.works[0].critique = {
    wuOriginal: '   ',
    thesis: '',
    moves: [
      {
        paragraphRange: [1, 0],
        technique: '',
        analysis: '起始段大于结束段且技法为空。'
      },
      {
        paragraphRange: [0, 2],
        technique: '一字',
        analysis: '   '
      }
    ],
    genreCraft: '',
    classicalRefs: [
      {
        critic: '金圣叹',
        source: '',
        point: '缺少出处字段。'
      },
      {
        critic: '',
        source: '古文评点',
        point: '缺少评点家字段。'
      },
      {
        critic: '方苞',
        source: '古文约选',
        point: ''
      },
      {
        critic: '姚鼐',
        source: '古文辞类纂',
        point: '超出三条上限。'
      }
    ],
    frontierLens: ' ',
    furtherReading: ''
  };
  bundle.works[1].critique = 'not-an-object';
  bundle.works[2].critique = {
    moves: [
      {
        paragraphRange: [0, 0],
        technique: '这是一个超过十个字的超长技法名称',
        analysis: '仅有一条机枢且技法名超长。'
      }
    ]
  };

  const res = validateCorpus(bundle);
  assert.strictEqual(res.ok, false);
  const joined = res.errors.join('\n');
  assert.match(joined, /critique\.wuOriginal must be a non-empty string/);
  assert.match(joined, /critique\.thesis must be a non-empty string/);
  assert.match(joined, /critique\.moves\[0\]\.paragraphRange/);
  assert.match(joined, /critique\.moves\[0\]\.technique must be a non-empty string/);
  assert.match(joined, /critique\.moves\[1\]\.paragraphRange/);
  assert.match(joined, /critique\.moves\[1\]\.analysis must be a non-empty string/);
  assert.match(joined, /critique\.genreCraft must be a non-empty string/);
  assert.match(joined, /critique\.classicalRefs must be an array of 0 to 3 objects/);
  assert.match(joined, /critique\.frontierLens must be a non-empty string/);
  assert.match(joined, /critique\.furtherReading must be a non-empty string/);
  assert.match(joined, /works\[1\]\.critique must be a plain object/);
  assert.match(joined, /works\[2\]\.critique\.moves must be an array of 2 to 7 objects/);

  // Also test malformed classicalRefs item fields when array length is within 0..3
  const refBundle = makeValidBundle();
  refBundle.works[0].critique = {
    classicalRefs: [
      { critic: '林纾', source: '', point: '缺失来源' },
      { critic: '吴汝纶', source: '古文辞类纂点勘', point: '  ' }
    ]
  };
  const refRes = validateCorpus(refBundle);
  assert.strictEqual(refRes.ok, false);
  const refJoined = refRes.errors.join('\n');
  assert.match(refJoined, /classicalRefs\[0\]\.source/);
  assert.match(refJoined, /classicalRefs\[1\]\.point/);

  // Also test overlong technique when moves length is valid (2)
  const techBundle = makeValidBundle();
  techBundle.works[0].critique = {
    moves: [
      { paragraphRange: [0, 0], technique: '单', analysis: '技法名不足两字。' },
      { paragraphRange: [1, 1], technique: '一二三四五六七八九十一', analysis: '技法名超过十字。' }
    ]
  };
  const techRes = validateCorpus(techBundle);
  assert.strictEqual(techRes.ok, false);
  assert.match(techRes.errors.join('\n'), /moves\[0\]\.technique must be 2 to 10 characters/);
  assert.match(techRes.errors.join('\n'), /moves\[1\]\.technique must be 2 to 10 characters/);
});

runTest('hydrateWorks attaches critique onto slim works and updates search index', () => {
  const fullBundle = makeValidBundle();
  const critiqueObj = {
    wuOriginal: '吴氏原评：篇法奇峭，气象宏阔。',
    thesis: '以双峰对峙见先忧后乐之主脑。',
    moves: [
      { paragraphRange: [0, 0], technique: '蓄势伏脉', analysis: '首段由贬谪重修起笔，暗伏全文议论线索。' },
      { paragraphRange: [1, 1], technique: '双峰对峙', analysis: '由阴晴二境翻出古仁人之心，点明全篇主旨。' }
    ],
    genreCraft: '骈散相间，音节铿锵。',
    classicalRefs: [],
    frontierLens: '可联系宋代士大夫政治文化史细读。',
    furtherReading: '参读清吴楚材《古文观止》卷九评点。'
  };
  fullBundle.works[0].critique = critiqueObj;

  const slimBundle = clone(fullBundle);
  delete slimBundle.works[0].editorNote;
  delete slimBundle.works[0].skeleton;
  delete slimBundle.works[0].paragraphs;
  delete slimBundle.works[0].critique;

  const index = buildCorpusIndex(slimBundle);
  assert.strictEqual(index.worksById.yueyanglou_ji.critique, undefined);

  const count = index.hydrateWorks([fullBundle.works[0]]);
  assert.strictEqual(count, 1);
  assert.deepStrictEqual(index.worksById.yueyanglou_ji.critique, critiqueObj);

  const searchHits = index.filterWorks({ query: '双峰对峙' });
  assert.deepStrictEqual(searchHits.map((w) => w.id), ['yueyanglou_ji']);
});

console.log('ALL SCHEMA TESTS PASSED');
