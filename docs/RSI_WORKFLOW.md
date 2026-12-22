# 《古文观止》受控自举改进工作流（Controlled RSI Flywheel）

本文档规定剩余七卷（卷二、卷三、卷四、卷五、卷六、卷十、卷十二，共 111 篇）的语料生产、校勘蒸馏、回归验证与复利迭代规范。目标是在保证文献严谨度与前端工程质量只升不降的前提下，将每一卷暴露的新问题沉淀为可自动执行的规则与脚本。

## 1. 三条硬性护栏（Hard Guardrails）

1. **单调校验谕示（Monotonic Oracle）**：所有自动化测试、语料校勘规则（`data/philology_rules.json`）、安全与 CSP 门禁以及浏览器回归断言只增不减。严禁为了通过某一批次而删除、注释或放宽既有校验项。
2. **人工审美与文献复核（Human-in-the-Loop Taste & Literary Review）**：自动化脚本负责结构合法性、字数精确对齐、异体字排查与前端无回归；学术案语分寸、互文实证的文献学依据、专题选辑（`data/editions.json`）策展脉络与异文取舍保留人工审读与裁定。
3. **外部状态变更须显式授权（Explicit Authorization for External Actions）**：任何 `git push`、线上部署触发或公开仓库状态变更，必须获得操作者明确指令后方可执行；本地门禁全部通过不等于自动推送。

## 2. 单卷四步闭环（Run -> Distill -> Regress -> Compound）

每推进一整卷（以第 `N` 卷为例），严格按以下四步闭环执行：

### 第一步：执行生产（Run）

1. 抓取并缓存该卷维基文库公共领域简体原文：
   ```bash
   python scripts/guwen/build_volume.py --fetch-volume <N>
   ```
2. 按 `scripts/guwen/prompts/annotate_work.md` 的整卷并行批次规范，切分篇目并行产出 `tmp/volNN_part_a.json`、`tmp/volNN_part_b.json`、`tmp/volNN_part_c.json`。
3. 合并批次产物并回填至 `data/volumes/vol_NN.json` 与 `data/relations_sample.json`：
   ```bash
   python scripts/guwen/build_volume.py --merge-volume <N> tmp/volNN_part_a.json tmp/volNN_part_b.json tmp/volNN_part_c.json
   ```
4. 运行确定性候补关系推荐脚本，排查低度数或跨卷孤立风险篇目，人工遴选补充高价值跨卷互文边与专题选辑：
   ```bash
   node scripts/guwen/suggest_relations.js --volume <N> --max-degree 1 --top 5
   ```

### 第二步：问题蒸馏（Distill）

复盘本卷撰写、合并与校勘中暴露的所有新缺陷，沉淀至持久化规则与文档，不让同类错误在后续卷次复现：

1. 将新发现的繁简一对多错字、扩展区生僻字、OCR 误识或标点异常补充至 `data/philology_rules.json`。
2. 如发现提示词歧义或常见格式偏差，精简更新 `scripts/guwen/prompts/annotate_work.md`。
3. 在 `docs/rsi_metrics.json` 的 `batches` 数组中追加本卷的遥测记录（新增篇数、累计篇数、关键发现与蒸馏产物）。

### 第三步：全量回归（Regress）

通过单命令门禁完成编译、资产内容哈希加戳、六项静态与安全/PII 校验、无头 Chrome CDP 浏览器回归及十二卷进度汇总：

```bash
node scripts/guwen/run_gates.js --compile --browser --status
```

该命令依次覆盖：
- `build_volume.py --compile` 与 `stamp_asset_versions.js`
- `test_schema.js`（数据结构与检索索引）
- `test_graph.js`（图谱布局与渲染）
- `validate_corpus.js`（外键完整性与本地 WebP 资源）
- `proofread_corpus.js`（受控词表、目录顺序、字数、名句、零孤立节点与古籍校勘）
- `stamp_asset_versions.js --check`（LF 归一化内容哈希一致性）
- 安全头、严格 CSP、零外部 CDN、UTF-8 无 BOM 与本地路径/个人信息防泄露扫描
- `verify_browser.js`（基于真实 `edgeone.json` 头的无头 Chrome 回归，验证零报错、卷次计数、选辑图谱、悬停防劫持、单篇星图 11 节点上限及三端视口零横向溢出）

### 第四步：复利验收（Compound）

在人工审阅 `git diff` 与浏览器截图（默认 `tmp/verify_browser_latest.png`）并获得操作者明确推送授权后，提交并推送至 `main`，随即运行线上验收脚本确认线上站点与 GitHub Actions CI 均已对齐本地 `HEAD`：

```bash
node scripts/guwen/verify_live.js
```

单次快速探测可使用 `node scripts/guwen/verify_live.js --once`。仅当线上页面、数据版本哈希与 CI 工作流均与本地 `HEAD` 一致且返回退出码 `0` 时，本卷闭环正式完成。
