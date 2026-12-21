# 《古文观止》善本选辑多维阅读与关系图谱架构计划

本计划面向本地开发与分阶段 PR 交付，围绕《古文观止》构建纯静态、零构建依赖的古典文献阅读与关系图谱应用，直接适配 EdgeOne Pages 静态托管与自动化校验门禁。

## 1. 产品定位与核心原则

全站以“善本选辑”为审美与组织基调，克制呈现纸墨版式、分级精读与强语义互文关系，避免浮夸动效、百科式堆砌和无边界力导向毛线团。

### 1.1 三层渐进阅读深度

每篇入选文章在数据结构与界面呈现上严格分层，读者的注意力按需逐层下潜：

1. **导读层**：编者按（`editorNote`）、3 至 6 条篇章结构骨架（`skeleton`）、可定位名句（`famousQuotes`）与篇目元信息，用于快速把握立意与章法。
2. **精读层**：原典分段正文（`paragraphs[].segments`），难词典故以 `gloss` 行内角标挂载，点击就地浮层展开释义而不推走正文版面。
3. **互参层**：逐段今译对照（`translation`）、以当前篇目为中心的 1 至 2 跳强语义关系图谱，以及与篇目绑定的山川风物或古画名迹卡片（`places`）。

### 1.2 山川风物与古画名迹卡片

地点视觉资产采用“公版古画名迹 + CC 协议山川实景/俯瞰全景”混合策略，服务于空间想象与文献互证，而非装饰性配图。每张图片必须本地化存放在 `assets/places/*.webp`，单图体积不超过 150 KB，并完整记录 `caption`、`author`、`sourceUrl` 与 `license`。

### 1.3 硬禁区（所有 PR 必须遵守）

1. 禁止热链外部图片或使用来源不明、无授权信息的图像素材；所有 `place.media.path` 必须以 `assets/places/` 开头、以 `.webp` 结尾，且文件实际存在于仓库内且不大于 153600 字节。
2. 禁止渲染全局无筛选的力导向关系毛线团；图谱视图只允许展示单篇 1 至 2 跳局部图谱（`getEgoGraph`）或指定善本选辑的有序子图（`getEditionGraph`）。
3. 禁止使用无实证的弱语义关系边；所有边必须归入受控词表的 5 类强语义关系，禁止自环与重复边，且实证说明 `evidence` 须为非空短句（去首尾空白后不超过 30 字）。
4. 禁止使用受控词表之外的自由标签或悬空外键；任何语料更新必须通过 `node scripts/guwen/validate_corpus.js` 零错误校验。
5. 禁止在 V1 引入重型前端打包框架或后端服务；全部页面、样式与脚本保持纯原生 HTML/CSS/JS，可直接静态部署至 EdgeOne Pages。
6. 禁止在未经真实浏览器画面实测的情况下宣称界面或排版完成；所有带 `review-gated` 标记的 UI PR 须附截图或 DOM 断言证据。
7. 禁止在图谱连线上使用鼠标悬停事件改写当前锁定的“互文实证”目标；指针扫过无关箭头仅允许轻度视觉反馈，切换实证内容必须由显式点击连线或带关系色点的关联胶囊触发。

### 1.4 已定稿的双视图融合形态

基于双原型实测比选，正式版采用 **“善本精读（方案 A）+ 文脉导览（方案 B）”双视图融合**：顶栏一键切换（`Alt+1` / `Alt+2`）并保持当前篇目与 URL 参数同步。精读视图承接多维交叉筛选、舒展正文三层渐进阅读与右侧局部导图/风物/章法三页签；导览视图承接善本选辑脉络图、点击锁定式互文实证条与底部风物图志横廊，并在阅读抽屉提供直达精读视图的入口。

## 2. 六表规范化数据契约（Single Source of Truth）

所有语料以 UTF-8 无 BOM 的 JSON 文件存放在 `data/`，由 `js/guwen/schema.js` 提供浏览器（`window.GuwenSchema`）与 Node（`module.exports`）双端一致的校验器与只读索引器。

| 表名 | 样本/主文件路径 | 职责 |
|---|---|---|
| `taxonomy` | `data/taxonomy.json` | 封闭受控词表（朝代、文体、写作目的、母题、5 类关系、难度、篇幅、风物图类） |
| `anthologies` | `data/anthologies.json` | 传统卷次编排，按卷收录有序 `workIds` |
| `editions` | `data/editions.json` | 策划型“善本选辑”专题阅读路径，含 `orderedWorkIds` |
| `places` | `data/places_sample.json` | 地标与风物节点，含本地 WebP 图像及完整版权溯源 |
| `works` | `data/works_sample.json` | 篇目正文、三层阅读字段与封闭分面标签 |
| `relations` | `data/relations_sample.json` | 篇目间强语义有向关系边与 30 字内实证 |

### 2.1 核心数据结构

```ts
export type TextSegment =
  | { type: "text"; content: string }
  | { type: "gloss"; content: string; note: string };

export type Paragraph = {
  segments: TextSegment[];
  translation: string;
};

export type FamousQuote = {
  text: string;
  paragraphIndex: number;
};

export type PlaceMedia = {
  path: string; // 必须为 assets/places/*.webp，禁止外链，单图 <= 150 KB
  kind: "painting" | "scenic" | "aerial";
  caption: string;
  author: string;
  sourceUrl: string;
  license: string;
};

export type Place = {
  id: string;
  name: string;
  modernName?: string;
  region?: string;
  summary?: string;
  coords?: [number, number];
  media: PlaceMedia;
};

export type Work = {
  id: string;
  title: string;
  author: string;
  dynastyId: string;
  genreId: string;
  purposeIds: string[];
  topicIds: string[];
  difficultyId: string;
  lengthBandId: string;
  placeIds: string[];
  yearLabel: string;
  yearApprox: number;
  charCount: number;
  curriculumTag: string;
  editorNote: string;
  skeleton: string[]; // 3 至 6 条结构脉络
  famousQuotes: FamousQuote[];
  paragraphs: Paragraph[];
};

export type RelationEdge = {
  fromWorkId: string;
  toWorkId: string;
  kind: "responds_to" | "echoes_motif" | "same_event" | "mentor_peer" | "genre_lineage";
  evidence: string; // 非空且 trim 后 <= 30 字
};
```

### 2.2 只读查询索引接口（`buildCorpusIndex`）

`buildCorpusIndex(bundle)` 返回冻结查找表与纯查询函数：

- 查找表：`worksById`、`placesById`、`editionsById`、`taxonomyMaps`。
- `filterWorks(criteria)`：支持 `dynastyId`、`genreId`、`purposeId`、`topicId`、`placeId`、`difficultyId`、`lengthBandId`、`editionId`、`author`、`query` 多分面逻辑与过滤与全文子串检索。
- `getEgoGraph(workId, { depth = 1 })`：返回以 `workId` 为中心的 1 跳或 2 跳有类型局部子图，并对节点上限做清洁截断。
- `getEditionGraph(editionId)`：返回选辑内有序篇目及彼此间的全部强语义关系。
- `getPlaceWithWorks(placeId)`：返回风物节点及其关联篇目，按 `yearApprox` 编年升序排列。

## 3. 四阶段 PR 路线与依赖图

```text
PR-01 (仓库初始化、计划书、受控词表、六表校验器与单元测试)
  └── PR-02 (10 篇黄金样本、善本选辑、强语义关系与本地风物图卡)
        ├── PR-03 (善本阅读器、三层渐进交互与多分面筛选) [review-gated]
        └── PR-04 (局部关系图谱、善本脉络、EdgeOne 静态部署与 CI 门禁) [review-gated]
```

PR-03 与 PR-04 均基于 PR-01 契约与 PR-02 样本开发，样式与模块边界清晰，可串行审阅或由独立分支并行推进。

## 4. 分阶段 PR 清单

### PR-01. 基础契约、词表、校验器与单元测试

- [x] **依赖**：无。
- [x] **交付文件**：`.gitignore`、`docs/GUWEN_PLAN.md`、`data/taxonomy.json`、`js/guwen/schema.js`、`scripts/guwen/validate_corpus.js`、`scripts/guwen/test_schema.js`。
- [x] **构建内容**：固化六表规范化契约、8 组封闭受控词表、双端无依赖校验与只读查询索引器、本地风物图片存在与体积门禁脚本以及完整行为单元测试。
- [x] **Unit 验证**：`node scripts/guwen/test_schema.js` 退出码为 0，覆盖合法语料查询、越界词表、悬空外键、自环与超长实证、外链图片拦截、缺失注音释义与名句越界索引、HTML 转义防 XSS。
- [x] **Live 验证**：无浏览器 UI 改动。

### PR-02. 黄金样本语料与本地风物视觉资产

- [ ] **依赖**：PR-01。
- [ ] **交付文件**：`data/anthologies.json`、`data/editions.json`、`data/places_sample.json`、`data/works_sample.json`、`data/relations_sample.json`、`assets/places/*.webp`。
- [ ] **构建内容**：录校 10 篇跨朝代代表篇目，编写三层渐进阅读内容与强语义互文关系，整理公版古画与 CC 实景风物图卡并压缩至 150 KB 以内。
- [ ] **Unit 验证**：`node scripts/guwen/validate_corpus.js` 输出通过摘要且退出码为 0。
- [ ] **Live 验证**：抽检所有 WebP 资产清晰度、版权字段完整度与字数统计一致性。

### PR-03. 善本阅读主界面与多维筛选抽屉（review-gated）

- [ ] **依赖**：PR-01、PR-02。
- [ ] **交付文件**：`index.html`、`css/guwen_folio.css`、`js/guwen/reader_app.js`。
- [ ] **构建内容**：实现善本版式双栏/单栏自适应阅读页、导读/精读/互参三层切换、行内 `gloss` 浮层释义、多分面筛选抽屉、全文关键词检索以及山川风物卡片抽屉。
- [ ] **Unit 验证**：筛选状态同步与 URL 参数序列化、安全 HTML 渲染转义测试。
- [ ] **Live 验证**：真实浏览器桌面与移动端视口实测，验证打开 `gloss` 不引发布局抖动、切篇保持清晰可读、全部本地风物图正常加载无 404。
- [ ] **Perf 验证**：首屏静态资源加载无阻塞，切换篇目与分面筛选 DOM 更新低于 16 ms。

### PR-04. 局部关系图谱、善本脉络与 EdgeOne CI 门禁（review-gated）

- [ ] **依赖**：PR-01、PR-02、PR-03。
- [ ] **交付文件**：`js/guwen/relation_graph.js`、`.github/workflows/ci.yml`（或仓库 CI 校验脚本）、EdgeOne 静态发布说明。
- [ ] **构建内容**：基于原生 SVG 绘制 1 至 2 跳局部图谱与善本选辑有序脉络，按 `taxonomy.relationKinds` 着色并悬浮显示 30 字实证；点击节点跳转对应篇目；补齐静态站 CI 校验与 EdgeOne Pages 发布配置。
- [ ] **Unit 验证**：图谱布局坐标确定性与无重叠断言。
- [ ] **Live 验证**：真实浏览器实测单篇 1 跳/2 跳切换与选辑子图联动，确认节点文字可读、边色与图例一致。
- [ ] **Perf 验证**：单次子图重绘耗时低于 20 ms。

## 5. EdgeOne 静态部署与 CI 门禁

项目产出的全部运行文件均为静态资源（`index.html`、`css/`、`js/`、`data/`、`assets/`），无需服务端运行时或构建转译：

1. **部署目录**：EdgeOne Pages 直接指向仓库根目录（或发布脚本同步的纯静态输出目录，排除 `scripts/` 与 `docs/`）。
2. **缓存策略**：`assets/places/*.webp` 使用长缓存；`data/*.json` 与 `js/guwen/*.js` 使用内容校验或短缓存策略。
3. **CI 必过门禁**（合入 `main` 前全部返回退出码 0）：
   - `node scripts/guwen/test_schema.js`（契约与查询索引单元测试）。
   - `node scripts/guwen/validate_corpus.js`（六表外键、词表、30 字实证与本地 WebP 存在性及 150 KB 上限检查）。
   - UTF-8 无 BOM 与无外部图片热链静态扫描。
