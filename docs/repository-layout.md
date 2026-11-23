# 仓库结构

根目录保留 `index.html`、`package.json`、锁文件、`wrangler.jsonc`、`eslint.config.js`、`README.md`、`AGENTS.md` 和忽略规则。业务源码、样式、测试和工具按职责归档。

| 目录 | 用途 |
| --- | --- |
| `src/app/` | 管理端／门店端入口、平台端入口、登录启动和云端客户端 |
| `src/features/` | 按 accounts、catalogue、stores、tasks、overview、settlement、notifications、flow 分组的界面模块 |
| `src/shared/` | 前后端共用的业务模型、数量单位、日期／金额、通知和 Flow 数据逻辑 |
| `src/ui/` | 下拉／日历、动效、头像编辑、目录卡片、品牌组件 |
| `src/styles/` | 共享及功能样式；构建保持原来的 CSS 加载顺序 |
| `backend/` | Worker、账号与权限、业务存储、AI 服务；SQL 迁移继续位于 `backend/migrations/` |
| `tests/frontend/` | 前端 DOM 回归 |
| `tests/backend/` | 后端权限、存储、账号和业务回归 |
| `tests/flow/` | 本地 Copilot／Flow 服务回归 |
| `tests/helpers/` | 测试共用辅助函数，包括平台对应的私有文件权限检查 |
| `tests/fixtures/` | 测试专用素材；`tests/model.test.mjs` 为业务模型回归 |
| `scripts/build/` | 正式前端构建、PDF 引擎和字体构建 |
| `scripts/dev/` | 4173 静态演示、8787 账号开发服务、手机预览、一键登录与空种子设置 |
| `scripts/flow/` | 本地 Copilot SDK、连接、会话归档及运行桥接 |
| `scripts/lib/` | 工具共用路径配置 |
| `scripts/checks/` | 综合测试收集与执行入口 |
| `scripts/legacy/` | 旧 Safari／Dashboard 发布及手动检查脚本，只在明确需要时运行；其中 `qa/` 为历史浏览器检查 |
| `public/` | 对外字体、品牌、图片与 vendor 资源；根 favicon 和 Flow 图标源文件在 `public/icons/` |
| `docs/` | 产品和维护文档 |
| `design/` | 已确认的素材包及源脚本纳入 Git；解压副本、生成目录和临时预览忽略 |
| `private-preview/` | 私有本地数据、预览、资料与历史临时产物，Git 忽略 |
| `private-deploy/` | 私有发布工具、备份与可恢复的历史发布快照，Git 忽略 |

## 设计素材

`design/kuraflow-components/` 随仓库保存三份正式文件：

- `kuraflow-components.zip`：完整定稿素材包，包含四组品牌部件、三色明暗版本、预览、配色清单和生成源。
- `prepare.py`：校验压缩包，或显式解压到新目录／空目录；默认不展开素材。
- `source/brand-master.py`：独立矢量生成源，生成结果不覆盖定稿包。

校验和解压只需要 Python 3 标准库。从项目根目录运行，解压时指定新的空目录：

```sh
python3 design/kuraflow-components/prepare.py verify
python3 design/kuraflow-components/prepare.py extract --output /tmp/kuraflow-brand-review
```

包内的历史端口说明以 `AGENTS.md` 的当前映射为准：平台端紫色、管理端蓝色、门店端橙色；定稿字形和色值保持不变。

`.gitignore` 仅放行上述三份正式文件。解压副本、`source/generated-master/`、临时预览、依赖和构建产物继续忽略。`private-preview/` 与 `private-deploy/` 也继续忽略，其中的真实资料、凭据和备份应单独私有保存，不能当作可随意清理的临时产物。

## 启动与构建

从项目根目录运行，命令名称和端口不变：

```sh
npm run setup:local
npm start
npm run dev:accounts
npm run build:cloud
npm run check:js
npm run check:i18n
npm run test:all
npm test
npm run test:frontend
npm run test:backend
npm run test:flow
```

`test:all` 是综合回归入口：自动收集 `tests/` 根目录和子目录的全部 `*.test.mjs`，包括前端、后端、本地 Flow 与根目录业务测试，每个文件只运行一次。它直接调用 Node 测试运行器，不串联现有分组命令，因此不会重复执行同时属于 `test:frontend` 和 `test:flow` 的 `flow-ui.test.mjs`。运行前自动执行空种子设置，已有种子使用独占创建保护，不会被覆盖。可用 `npm run test:all -- --list` 只查看收集清单，不创建种子、不执行测试；Node 测试选项使用 `--test-option=value` 形式传递，例如 `npm run test:all -- --test-concurrency=2`。

`npm test` 保留快速业务模型回归；`test:frontend`、`test:backend`、`test:flow` 保留定向入口。`test:flow` 包含本地 Flow runtime 测试。历史手动检查脚本不在这些自动测试命令里；不要批量执行 `scripts/legacy/`，其中包含真实发布和迁移操作。

`check:js` 使用 ESLint 的 `no-undef` 检查 `src/`、`backend/`、现行 `scripts/` 和 `tests/`，声明浏览器、Node、Worker 的标准全局，不执行产品代码。它用于拦截未声明的函数或变量，不引入格式化要求。构建产物、私有目录、外部静态库及冻结的 `scripts/legacy/` 不参与检查。

### Flow 权限测试的平台差异

Linux/macOS 保留文件 `0600`、目录 `0700` 的精确 POSIX mode 断言。Windows 的 `stat.mode` 不是 NTFS DACL，只有对应的 POSIX 子测试明确标记跳过；原有功能、租户/个人隔离、凭据不回显及运行目录隔离的断言仍全部执行。

Windows 另使用系统 PowerShell 的只读 `Get-Acl` 检查实际临时文件与目录：所有者须为当前账号、SYSTEM 或 Administrators，当前进程可读写，并拒绝 Everyone、Authenticated Users、Users 这些广泛组的内容读写、删除或权限接管授权。测试不修改系统权限。该检查不把自定义账号/组授权等同于 POSIX 的组/其他用户位，也不是完整的 Windows 有效访问权审计；精确 owner-only mode 仍需 Linux/macOS 的对应测试确认。若临时目录给广泛组开放了访问，Windows ACL 子测试会明确失败，而不会仅因系统类型而忽略。

模型和依赖初始目录的界面测试使用 `tests/fixtures/business-seed.mjs` 的合成记录，通过测试内构建别名加载实际业务模型，不依赖开发者的真实客户目录。其余测试可在 `setup:local` 创建的空种子环境运行；不需要复制私有客户资料来执行测试。

`dist-cloud/` 和 `dist-worker/` 保留为生成目录，`.wrangler/` 保留本地 Wrangler 状态。已有账号开发数据仍位于 `private-preview/accounts-runtime/`，密钥位置和业务 localStorage 键没有变化。

## 静态 URL 与私有数据

磁盘源码路径和浏览器公开 URL 分开维护。`scripts/lib/project-paths.mjs` 声明原根文件名与现有源码路径的对应关系。4173 旧模块 URL 会重定向到新的源码 URL，让 ES module 的相对引用从正确目录解析；CSS、品牌、商品图片、PDF 引擎和字体的公开 URL 保持原样。生产页面仍使用构建后的资源，不公开源码目录。

本地真实种子保存于 `private-preview/data/business-data.js`，共用代码通过 `src/shared/business-data.js` 边界模块读取。生产构建将这个边界替换为 `src/shared/cloud-seed.js`；前端构建还检查依赖图，避免私有种子进入公开包。`setup:local` 仅在种子不存在时创建空数据，不覆盖已有文件。

原根目录 `materials/`、`materials-derived/` 已移入 `private-preview/`；原 `tmp/`、`output/` 和根预览截图放入 `private-preview/archive/`。文件保留，未清理业务资料。原 `materials/...` 本地演示 URL 继续使用明确的文件白名单。

## 维护约定

- 新功能放入对应 `src/features/<功能>/`；真正跨功能的纯业务逻辑放入 `src/shared/`，通用界面组件放入 `src/ui/`。
- 新 CSS 放入 `src/styles/` 并沿用现有加载顺序；新增公开 URL 时同步构建与本地服务映射。
- 数据库迁移和生产资源绑定保留在原位置，不因源码重组而修改账号、数据库或密钥。
- 历史发布快照保持冻结状态，历史文档里的路径代表当时版本。当前源码位置以本文件和路径配置为准。
- 目录整理的移动映射及整理前源码快照保存在本地 `private-preview/reorganization/`，供恢复与核对。
