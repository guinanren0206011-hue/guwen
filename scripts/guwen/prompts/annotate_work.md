# 《古文观止》单篇语料精校与标注规范

你正在为开源古文知识库编写符合 `js/guwen/schema.js` 与 `scripts/guwen/proofread_corpus.js` 校验门禁的标准 JSON 篇目。请严格遵守以下全部硬性约束，输出单一、可直接解析的 JSON 对象（不要附加 Markdown 解释或多余前后缀）。

## 1. 封闭受控词表（严禁自造 ID）

所有分类字段必须取自 `data/taxonomy.json` 的封闭枚举，具体允许值由调用端附在提示词末尾：

- `dynastyId`：仅允许 `pre_qin` / `han` / `wei_jin` / `tang` / `song` / `ming`（须与 `data/guwenguanzhi_catalog.json` 严格一致）。
- `genreId`：仅允许 `ji` / `xu_ba` / `youji` / `fu` / `shilun` / `shudu` / `zouyi` / `zhuanji` / `aiji` / `shuo_bian` / `ming_zan`。
- `purposeIds`：1 至 3 个不重复 ID（取自 `taxonomy.purposes`）。
- `topicIds`：1 至 3 个不重复 ID（取自 `taxonomy.topics`）。
- `difficultyId`：仅允许 `intro` / `intermediate` / `advanced`。
- `lengthBandId`：须由精确汉字数 `charCount` 唯一决定：
  - `short`：`1 <= charCount <= 200`
  - `medium`：`201 <= charCount <= 600`
  - `long`：`charCount >= 601`
- `placeIds`：仅引用 `data/places_sample.json` 中已存在的 `place.id`；若暂无对应地点，填 `[]`。

## 2. 原文完整性与字数校核

1. 原文必须基于提供的维基文库（公共领域）简体全文完整收录，**严禁删节、跳过段落或使用省略号**（原文字段中禁止出现 `……` 或 `...`）。
2. 每段 `paragraphs[i]` 由 `segments`（`type: "text"` 与 `type: "gloss"` 交替拼接）与 `translation` 组成。将单段所有 `segments[].content` 顺序无缝拼接后，必须准确还原该段完整原文。
3. 全篇安排 **6 至 12 处行内注释**（`type: "gloss"`），兼顾高中课标与大学中文系精读需求，重点覆盖：
   - 难字通假、古今异义与特殊虚词；
   - 典故出处、官制礼俗与历史人地名；
   - 关键句式倒装或词类活用。
   每条 `note` 须简洁确凿、直指语境义，避免冗长套话。
4. `charCount` 必须严格等于全篇所有 `paragraphs[].segments[].content` 拼接后匹配正则 `[\u4e00-\u9fff]` 的汉字总数（不含标点、空格与注释内容）。

## 3. 现代白话今译、章法脉络与名句定位

1. `translation`：每段独立撰写流畅、准确、直译为主兼顾语气的原创白话今译，不得照搬现代有版权译本，也不得遗漏原文关键义项。
2. `skeleton`：**3 至 6 条**简洁短句，按原文起承转合勾勒全篇章法脉络。
3. `famousQuotes`：**2 至 4 条**代表性名句，每条包含 `{ "text": "...", "paragraphIndex": N }`。
   - `text` 必须是对应段落 `paragraphs[N]` 拼接原文中的**逐字连续子串**（含标点与字形须 100% 匹配，建议不含句末标点或与原文标点完全一致）。
   - `paragraphIndex` 为 0 起始索引，不可越界。

## 4. 案语风格与禁用表达红线

1. `editorNote`：撰写 80 至 160 字的学术提要案语，交代写作背景、核心立意、章法特色与文章史位置。
2. **禁止破折号**：`editorNote`、`colophon`、`themeSummary`、`evidence`、`summary` 中严禁使用 `—` 或 `——`（改用逗号、分号、冒号或括号）。
3. **禁止网感标题党词汇**：严禁出现 `逆境自救`、`顶级说服术`、`必看`、`爆款`、`干货`、`底层逻辑`、`赋能` 等营销化表达。
4. `yearLabel` 使用传统纪年加公历年份格式（如 `春秋鲁僖公三十年（前630）`、`北宋元丰五年（1082）`），`yearApprox` 为对应整数年份（公元前为负数，如 `-630`）。
5. `curriculumTag` 填教材/选本定位（如 `高中课标必背`、`初中必背`、`经典选读`），若无课标要求可填 `""`。

## 5. 五类强类型篇际关系（零孤立节点）

为本篇提供 1 至 4 条 `relations`（将合并至 `data/relations_sample.json`），确保每篇在图谱中度数 `>= 1`：

- `kind` 仅允许五类：`responds_to`（呼应辩驳）、`echoes_motif`（母题互文）、`same_event`（同史互证）、`mentor_peer`（师友文统）、`genre_lineage`（文体演进）。
- `fromWorkId` 与 `toWorkId` 必须指向当前篇目与已收录（或同批收录）的真实 `workId`，禁止自环与重复 `(fromWorkId, toWorkId, kind)` 三元组。
- `evidence` 为简洁学术依据，**不超过 30 个汉字/字符**，且不得含 `—` 或 `——`。

## 6. 输出 JSON 模板

```json
{
  "work": {
    "id": "<catalog.workId>",
    "title": "<catalog.title>",
    "author": "<catalog.author>",
    "dynastyId": "<catalog.dynastyId>",
    "genreId": "<taxonomy.genres[].id>",
    "purposeIds": ["<taxonomy.purposes[].id>"],
    "topicIds": ["<taxonomy.topics[].id>"],
    "difficultyId": "<intro|intermediate|advanced>",
    "lengthBandId": "<short|medium|long>",
    "placeIds": [],
    "yearLabel": "<朝代纪年（公元年）>",
    "yearApprox": 0,
    "eventLabel": "<核心史事或写作缘起短标签>",
    "charCount": 0,
    "curriculumTag": "",
    "editorNote": "<学术案语，无破折号，无营销词>",
    "skeleton": [
      "<脉络步骤一>",
      "<脉络步骤二>",
      "<脉络步骤三>"
    ],
    "paragraphs": [
      {
        "segments": [
          { "type": "text", "content": "..." },
          { "type": "gloss", "content": "...", "note": "..." },
          { "type": "text", "content": "..." }
        ],
        "translation": "..."
      }
    ],
    "famousQuotes": [
      { "text": "<逐字匹配原文子串>", "paragraphIndex": 0 }
    ]
  },
  "relations": [
    {
      "fromWorkId": "<workIdA>",
      "toWorkId": "<workIdB>",
      "kind": "<responds_to|echoes_motif|same_event|mentor_peer|genre_lineage>",
      "evidence": "<不超过30字的互文或史事依据>"
    }
  ]
}
```
