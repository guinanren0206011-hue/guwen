# 古文观止 · 文脉精读 / Guwen Atlas

> 十二卷精装善本与互文星图：纯静态、零构建的古典散文精读与文脉检索系统。

[![Live Site](https://img.shields.io/badge/Live%20Site-guwenatlas.top-8B3A2B?style=flat-square)](https://guwenatlas.top/)
[![CI](https://github.com/guinanren0206011-hue/guwen/actions/workflows/ci.yml/badge.svg)](https://github.com/guinanren0206011-hue/guwen/actions/workflows/ci.yml)
[![Corpus](https://img.shields.io/badge/Corpus-222%20%2F%20222%20%E7%AF%87-2E5B6B?style=flat-square)](https://guwenatlas.top/)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0%20(MIT%20%2B%20No%20Claude)-4A4756?style=flat-square)](./LICENSE)

本项目以清代吴楚材、吴调侯编选的《古文观止》十二卷正编 222 篇为完整语料，融合「善本精读」与「文脉导览」双视图，将传统选本阅读、四层章法评点、有向互文实证与山川风物图志统一于纯原生静态界面。全站不依赖外部 CDN 与前端构建框架，兼顾纸墨善本的克制版式与可复现的语料校勘工程门禁。

**Guwen Atlas** is a zero-build, pure-static digital edition and intertextual constellation atlas covering all 222 classical prose works across the 12 canonical volumes of *Guwen Guanzhi* (《古文观止》). It pairs a distraction-free folio reader (inline glosses, modern Chinese translations, and four-layer structural critiques anchored to original Qing-dynasty Wu commentaries) with an interactive thematic and ego-network atlas backed by 417 directed intertextual evidence edges and 7 attributed cultural landmark visuals.

## 界面实景预览

### 善本精读与章法评点联动

![善本精读视图：岳阳楼记正文与右侧章法评点联动高亮第 3 段极境蓄悲](docs/screenshots/read_critique.png)

*「善本精读」视图默认呈现《岳阳楼记》：右侧「章法评点」面板点选第 3 步机枢「极境蓄悲」后，正文对应段落同步柔和亮显，下方完整承接立意主脑、清·吴氏原评与学术延伸切口。*

### 文脉导览与专题星图

![文脉导览视图：迁客清音 6 篇专题星图、互文实证条、风物图志横廊与右侧章法评点抽屉](docs/screenshots/atlas_constellation.png)

*「文脉导览」视图默认载入「迁客清音」6 篇贬谪脉络星图：上方展示点击锁定式互文实证条，底部串联山川古画风物横廊，右侧阅读抽屉同步展开「章法评点」并支持一键切入精读模式。*

## 核心特性与语料规模

| 维度 | 现行覆盖与实现细节 |
|---|---|
| **全本语料** | 完整收录清·吴楚材、吴调侯十二卷正编 **222 / 222 篇**（100% 覆盖），横跨先秦、两汉、魏晋南北朝、唐、宋、明 **6 朝**，细分 **11 类文体**、9 类写作功用与 8 类思想母题。 |
| **双视图融合** | 顶栏一键切换（`Alt+1` / `Alt+2`）并保持篇目与 URL 参数同步：**「善本精读」**支持素读、虚线点按字词释义、逐段白话今译、局部互文导图与山川风物；**「文脉导览」**提供 **22 辑专题选本星图**与单篇二跳星图。 |
| **互文实证图谱** | 收录 **417 条**有向强语义关系边，归入「呼应辩驳」「母题互文」「同史互证」「师友文统」「文体演进」**5 类**受控关系；每条边均附文献实证短句，采用点击锁定机制防止指针扫过误改实证条。 |
| **四层章法评点** | 全本 **222 篇**均配备四层高阶评点：立意主脑与文眼、可点击联动高亮正文的章法机枢、文体与声气特征、全本 **222 篇**校定清·吴氏公版原评与历代名家评点脉络，以及现代学术深读切口与延伸书目。 |
| **山川风物图志** | 收录 **7 处**高清水陆风物与古画名迹（岳阳楼、醉翁亭、黄州赤壁、永州潇湘、绍兴兰亭、南昌滕王阁、武陵桃花源），采用公版古画与实景混合方案，全本地 WebP 存储，单图 `<= 120 KB`，逐条标明作者、出处与许可协议。 |

## 架构与工程亮点

- **纯静态与严格安全边界**：原生 HTML / CSS / ES6 / SVG 零构建运行，全站零外部 CDN 与零外链字体；`edgeone.json` 配置 6 项严格安全响应头，包含零 `unsafe-inline` 的 `Content-Security-Policy` 与 `Strict-Transport-Security`（HSTS）。
- **首屏拆包与分卷懒加载**：首屏通过单次请求加载 `data/boot_bundle.json`（Brotli 压缩后 **62.7 KB**，内置全库索引、关系图谱、选本目录与首篇《岳阳楼记》完整正文评点），其余 11 卷按阅读需要动态拉取 `data/volumes/vol_01..12.json`，所有静态资源均附带 LF 规范化内容哈希 `?v=<hash>` 以支持长期强缓存。
- **可复现语料与校勘流水线**：构建六重自动化门禁，涵盖 Schema 与索引单测、星图布局单测、语料外键与本地 WebP 体积校验、古籍字数对齐与 GB/T 15834 引号状态机校勘、清代吴氏原评确定性注入、资产哈希一致性检查，以及无头 Chrome CDP 多视口回归（`1440×900` / `1280×800` / `390×844`）。

## 目录结构

```text
guwen/
├── index.html                  # 单页入口（零内联脚本、零外部 CDN、boot_bundle 预加载）
├── edgeone.json                # EdgeOne Pages 6 项严格安全响应头配置
├── css/
│   └── guwen_folio.css         # 善本精装纸墨版式与双视图响应式样式
├── js/guwen/
│   ├── schema.js               # 浏览器 / Node 双端一致的数据契约校验与只读查询索引
│   ├── graph.js                # 选本有序星图、单篇二跳星图与 SVG 渲染引擎
│   ├── asset_manifest.js       # 静态资产与分卷 JSON 的内容哈希清单
│   └── app.js                  # 双视图状态管理、分卷懒加载、评点联动与无障碍交互
├── data/
│   ├── boot_bundle.json        # 首屏轻量聚合包（62.7 KB Brotli）
│   ├── volumes/vol_01..12.json # 十二卷分卷语料（按需懒加载）
│   ├── works_sample.json       # 编译后的 222 篇全库单表事实源
│   ├── relations_sample.json   # 417 条 5 类有向互文实证表
│   ├── editions.json           # 22 辑专题选本策展表
│   ├── places_sample.json      # 7 处山川风物元信息与图源许可归属表
│   ├── anthologies.json        # 十二卷总集目录索引
│   ├── taxonomy.json           # 朝代、文体、功用、母题与关系类型受控词表
│   ├── guwenguanzhi_catalog.json # 十二卷正编篇目基准目录
│   └── philology_rules.json    # 古籍校勘与繁简异体字规则表
├── assets/places/              # 7 幅本地化 WebP 古画与山川实景图（单图 <= 120 KB）
├── scripts/guwen/              # 编译、校勘、清代原评注入、全量门禁与 CDP/线上验证脚本
└── docs/
    ├── GUWEN_PLAN.md           # 产品架构、六表契约与硬禁区规范
    ├── RSI_WORKFLOW.md         # 受控自举改进工作流与单调校验护栏
    └── screenshots/            # 仓库展示用实景截图
```

## 本地预览与全量验证

本地启动静态服务（浏览器访问 `http://127.0.0.1:8080/`）：

```bash
python -m http.server 8080
```

执行全量编译、静态门禁、无头 Chrome CDP 回归与十二卷语料进度核验：

```bash
node scripts/guwen/run_gates.js --compile --browser --status
```

对线上站点 `https://guwenatlas.top/` 执行响应头、安全策略与首屏可用性巡检：

```bash
node scripts/guwen/verify_live.js
```

## 底本来源、图源归属与 MITNC-1.0 许可声明

本项目按权利属性区分三类内容，完整条款见 [LICENSE](./LICENSE)（`SPDX-License-Identifier: LicenseRef-MITNC-1.0`），系统架构与校勘工作流详见 [docs/GUWEN_PLAN.md](./docs/GUWEN_PLAN.md) 与 [docs/RSI_WORKFLOW.md](./docs/RSI_WORKFLOW.md)：

1. **原创源码与编辑评注（MIT + NO CLAUDE License / MITNC-1.0）**：项目全部前端代码、工程脚本、白话今译、行内字词释义、编者按、四层章法评点、专题选本编排及 417 条互文关系数据，均采用 **MITNC-1.0（MIT + No Claude）** 许可发布。除排除主体外，任何人均可按标准 MIT 权限免费使用、复制、修改、合并、发布、分发与二次开发；对 Anthropic, PBC 及其关联方、人员、爬虫与模型训练/评测系统（含 Claude、Claude Code、ClaudeBot、Claude-Web、Claude-User、Claude-SearchBot、anthropic-ai 等）保留全部权利，并依据欧盟 DSM 指令第 4(3) 条声明文本与数据挖掘（TDM）退出，衍生作品与再分发须继承该排除条款（`robots.txt` 亦同步声明排除上述爬虫）。
2. **古籍底本与清代原评（公有领域）**：全本 222 篇《古文观止》原文及清·吴楚材、吴调侯原评均取材自维基文库公有领域底本，其公有领域法律状态不受本仓库 MITNC-1.0 条款限制。
3. **山川风物与古画图志（Wikimedia Commons 原协议）**：`assets/places/*.webp` 中的 7 幅古画名迹与山川实景图片均源自 Wikimedia Commons，分别遵循 Public Domain、CC0 或 CC BY-SA 4.0 协议；每幅图像的题名、作者或馆藏机构、原始页面链接及具体许可证均逐条记录于 `data/places_sample.json`。
