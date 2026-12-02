# 场景验收脚本（不参与前端构建）

对 `/workspace/frontend` 的 Vue 工作台做端到端叙事验收，使用 Playwright + 本地 Chromium。

## 运行

```bash
# 1) 启动前端（二选一）
cd /workspace/frontend && npm run dev        # http://127.0.0.1:5173
# 或
cd /workspace/frontend && npm run build && npm run preview -- --port 4173 --host 127.0.0.1

# 2) 运行（本机 Chromium 依赖库解压在 ./libs 时需要 LD_LIBRARY_PATH）
cd /workspace/verify
LD_LIBRARY_PATH="$PWD/libs/usr/lib/aarch64-linux-gnu:$PWD/libs/lib/aarch64-linux-gnu" node scenario.mjs
BASE_URL=http://127.0.0.1:4173 \
LD_LIBRARY_PATH="$PWD/libs/usr/lib/aarch64-linux-gnu:$PWD/libs/lib/aarch64-linux-gnu" node scenario.mjs
LD_LIBRARY_PATH=... node extra-check.mjs     # 通用模块回归 + P9 重新查询后带入
LD_LIBRARY_PATH=... node resume-panel.mjs     # 普通 /route 面板续办竞态回归
```

## 最近结果

- `scenario.mjs`：63/63 通过（dev 与 production preview 各一次）。覆盖：北坡 Q-SITE-0001 钉住 P7/P8、
  南坡未提交草稿跨返回保留、模块历史隔离、乙另一窗口撤回 P7、冲突拒绝重新确认且不混淆同名 P8、
  快照 CSV 保留当时状态且不含 P9、P8 带入生成 RR-ROUTE-0001、双窗口同请求确认并回执 Q-SITE-0001、
  重送幂等仅一条路线、P8 撤回后 blocked 原稿保留并可从原查询续办、南坡 Q-SITE-0002 导出、旧清单原位复查。
- `extra-check.mjs`：10/10 通过（/visit 通用查询/动作/快照导出/登记；P9 重查后可带入）。
- `resume-panel.mjs`：7/7 通过。
- `downloads/` 保留了三份导出 CSV 样例。

脚本会自行播种 `field-notebook:entries`（P7/P8/P9、南坡 S1）并清理三个新存储键，
使用全新浏览器上下文，不依赖人工数据。
