# 开发与验证

从 [本地运行](../README.md#本地运行) 开始。测试使用模拟账号与临时数据库。不要把生产配置、真实订阅或服务凭据放进测试目录。

## 改哪里

| 目录 | 主要内容 |
| --- | --- |
| [src](../src/) | HTTP 接口、SQLite 数据、鉴权、订阅生成、计量和图表构建入口 |
| [public](../public/) | 页面、组件、样式与浏览器端构建产物 |
| [scripts](../scripts/) | 前端打包、节点检测、公开资源导出 |
| [deploy](../deploy/) | systemd 示例、Windows 管理入口和可选的桌面助手 |
| [test](../test/) | 服务端测试、浏览器操作、性能与兼容性检查 |

前端源码调整后运行 `pnpm build`。检查构建差异，再将对应产物一并提交。交互行为与术语见 [CONTEXT.md](../CONTEXT.md)。

## 常用检查

| 目标 | 命令 |
| --- | --- |
| 服务端、授权和计量 | `pnpm test` |
| 节点告警、桌面与私有任务 | `node --test test/node-alerts.test.mjs test/uk-desktop.test.mjs test/uk-relay.test.mjs` |
| 浏览器完整回归 | `pnpm test:browser` |
| 登录与首次改密 | `node test/browser-origin.mjs` |
| 个人规则与导出 | `node test/browser-rules.mjs` |
| 入口资源与缓存 | `pnpm test:delivery` |
| 节点管理与桌面助手 | `node test/browser-campus.mjs` |
| 无障碍交互 | `pnpm test:a11y` |
| 刷新开销 | `node test/refresh-performance.mjs` |
| 生产依赖检查 | `pnpm audit --prod` |

远端出口判断的模拟测试需要 Bash，Windows 使用 Git for Windows 附带的 Bash。没有 Bash 时该测试会跳过，请核对报告中的跳过数。测试替换网络命令，不访问真实校园网，也不发送真实私信。

### 浏览器

运行 `pnpm exec playwright install chromium` 安装默认浏览器。也可使用已安装的 Chrome。PowerShell 下执行以下命令。

```powershell
$env:PLAYWRIGHT_CHANNEL = 'chrome'
pnpm test:browser
```

使用 Chrome、Firefox 和 WebKit 进行额外兼容检查时，保持上面的 Chrome 设置并执行以下命令。

```powershell
pnpm exec playwright install firefox webkit
$env:PLAYWRIGHT_COMPAT_ENGINES = 'chrome,firefox,webkit'
pnpm test:compat
```

检查 `test-output/compatibility/results.json` 中各引擎是否实际运行。单一引擎成功不能替代其他引擎的验证。模拟视口不能证明真机行为。

### 规则与发布

- 本地可执行 `node test/rules-core.mjs /absolute/path/to/mihomo` 验证模拟配置。测试私有源时请勿提交真实 YAML、访问地址或诊断原文。
- 升级前检查两个入口、授权、订阅导出、计量与旧版缓存资源。回退时保留新产生的账本。详见[运维手册](operations.md#备份升级与回退)。
- 提交问题时附上版本、复现步骤、预期结果与脱敏截图。请把安全问题交由维护者私下处理。
