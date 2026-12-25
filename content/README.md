# content/ —— 内容流水线

四个目录各住一类东西、只有一个消费方。**创作规律在 `forge/knowledge-base/`（R1：AI 只读登记过的创作知识页）；定位只写 `forge/knowledge-base/Knowledge/产品/产品规划/账号定位.md`（R2）；Archive/ 禁止读写（R3）。**

R1 附则：登记表里 `ai: false` 的页（如产品版图）只给人看，注入时跳过，但仍显示在「知识库」页。路径表见 `scripts/knowledge-paths.mjs`。

```
content/
├── Inbox/          # 采集回来的原始内容（采集笔记 → 灵感库；爆款采集 → 每日自动条目），AI 不读
├── Projects/       # 内容流水线：作品/（一条作品）→ 发布排期/<账号>/待发布 → 已排期（文件位置即状态）→ 已发布
├── Resources/      # 外部资料：参考文章、对标账号、金句原文；只进不改
└── Archive/        # 过时材料，只进不出
```

- 新增创作规律 = 理解之后写进 `forge/knowledge-base/` 对应分区，并在 `scripts/knowledge-paths.mjs` 登记，再跑 `npm run gen:data`
- 点名引用：创作时指定「参考某篇」，按用户给的文件路径读取，不算破 R1
