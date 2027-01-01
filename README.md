<h1 align="center">
  <img src="docs/images/kenxu-mark.svg" width="54" alt=""><br>
  Kenxu Portal
</h1>

<p align="center"><strong>面向小团队的自托管代理订阅门户</strong><br>
一份 YAML，按人分配线路与规则。</p>

<p align="center">
  <a href="#本地运行">快速开始</a> ·
  <a href="docs/user-guide.md">连接指南</a> ·
  <a href="docs/operations.md">运维手册</a> ·
  <a href="https://github.com/DonsonHH/Kenxu-Portal/releases/latest">发布包</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/dashboard-dark.webp">
  <img width="100%" src="docs/images/readme/dashboard-light.webp" alt="Kenxu 成员仪表盘，展示本月用量、六条可用线路、近七天上传下载走势和各线路用量占比">
</picture>

<p align="center">
  <a href="#连接设备">手机端</a> ·
  <a href="#个人分流">规则预览</a> ·
  <a href="docs/images/readme/admin.webp">管理端</a> ·
  <a href="docs/images/readme/sites.webp">流量去向</a>
  <br><sub>所有截图均使用本地模拟数据。</sub>
</p>

管理员为每个账号勾选可用线路，成员在客户端导入一次个人订阅。以后调整线路或规则，刷新原链接即可同步。用量采集和故障告警可以按需启用。

## 本地运行

准备 Git、**Node.js ≥ 22.13** 和 pnpm。SQLite 随 Node.js 提供。[演示配置](docs/demo.yaml)可以在没有真实节点的情况下验证订阅分发。

```sh
git clone https://github.com/DonsonHH/Kenxu-Portal.git
cd Kenxu-Portal
pnpm install --frozen-lockfile
pnpm build
```

> [!IMPORTANT]
> `import` 会替换当前配置源。首次体验前确认 `DATA_DIR` 指向空目录，默认使用项目下的 `data/`。已有站点请先[备份](docs/operations.md#备份升级与回退)，不要导入 Demo。

在交互终端运行以下命令。创建管理员时输入两次密码，至少 12 个字符，输入时不回显。

```sh
pnpm admin create-admin owner
pnpm admin import docs/demo.yaml
pnpm start
```

1. 用 `owner` 登录[管理端 · 4451](http://127.0.0.1:4451)，进入「用户管理 → 创建账号」，设置初始密码，勾选 `Demo` 并保存。
2. 用新账号登录[用户端 · 4450](http://127.0.0.1:4450)，修改初始密码后重新登录。在「我的订阅」选择 Clash Verge，点击「下载 YAML」。
3. 打开 `Kenxu.yaml`，应当只有一个 `Demo` 节点，最后一条规则为 `MATCH,Route`。`demo.example` 是保留的示例域名，无法代理实际流量。

两个入口默认只监听本机。正式部署时，[通过 HTTPS 发布用户端](docs/operations.md#发布门户)，[管理端仅通过私有转发访问](docs/operations.md#私有管理入口)。请准备包含 `proxies` 列表的配置源，当前不支持 `proxy-providers`。实际流量由你提供的节点或网关承载。

## 连接设备

已有账号可以直接看[分设备连接指南](docs/user-guide.md)。先在「我的订阅」选客户端，再复制链接或一键导入。各格式的链接不能混用。

<p align="center">
  <img width="32%" src="docs/images/readme/mobile-dashboard.webp" alt="手机仪表盘中的月用量、快捷入口和七天趋势">
  <img width="32%" src="docs/images/readme/mobile-subscription.webp" alt="选择 Stash 后可复制订阅链接、一键导入或下载 iOS YAML">
  <img width="32%" src="docs/images/readme/mobile-nodes.webp" alt="手机节点状态页，按线路比较 HTTP 响应耗时并查看检测结果">
</p>

| 客户端 | 收到的内容 |
| --- | --- |
| Clash Verge Rev · Clash Meta for Android | Clash YAML，包含授权节点、策略组和分流规则 |
| Stash | iOS YAML，保留策略组和域名规则，移除桌面进程规则 |
| Shadowrocket | 授权的 VLESS 节点，路由在应用内设置 |

**订阅链接等同访问凭据。** 如有泄露，请在「我的订阅 → 订阅安全与重置」重置链接，再逐台更新设备。重置只会让旧链接失效，已下载的节点凭据需要管理员另行处理。

## 个人分流

假设全组共用五条规则，只有 Avery 需要让 `home.example` 走住宅线路、`docs.example` 直连。在「规则管理」选中 Avery，选择「优先补充个人规则」，只填这两行。

```text
DOMAIN-SUFFIX,home.example,US Home IPv6
DOMAIN-SUFFIX,docs.example,DIRECT
```

点击「校验并预览」。右侧先列出两条个人规则，再接上五条全局规则。图中 `US Home IPv6 x2` 表示这条住宅 IPv6 线路经过链式代理，前置和出口分别计量。

![规则编辑器里只写两条补充规则，右侧 Clash 导出预览显示七条有效规则，首条线路带 x2 标记](docs/images/readme/rules.webp)

保存后让 Avery 刷新订阅，其他成员的规则保持不变。也可以让成员继承全部全局规则，或分配独立规则列表。三种方案都受节点授权限制。[查看规则校验和个人策略组选项](docs/operations.md#分流规则与个人分配)

## 用量与监测

<details>
<summary><strong>管理后台</strong> · 查看全站趋势、成员用量与采集器上报状态</summary>

![管理员仪表盘中的全站流量趋势、本月成员用量排行和近期上报线路](docs/images/readme/admin.webp)

</details>

<details>
<summary><strong>流量去向</strong> · 按时间、来源和网站筛选单个成员的连接用量</summary>

<p align="center"><img width="620" src="docs/images/readme/sites.webp" alt="管理员查看 Avery 的流量去向，按主域名汇总连接字节，并标明采集覆盖范围"></p>

</details>

- **按人计量**需要[注册受管节点并接入 Xray 采集器](docs/operations.md#节点计量与第三方中转)。月用量按北京时间合计上传和下载，绕过受管入口的直连流量不计入。默认的 100 GB 只用于展示比例。
- **网站排行**需要启用连接分类。管理端按主域名显示用量超过 10 MiB 的前十项，分类字节不会再次计入总账。来源和目标等元数据保留 30 天，启用前请告知成员。[采集范围与隐私](docs/operations.md#用量详情与来源归属170)
- **节点状态**显示检测主机经线路访问测试站的 HTTP 响应耗时。即使检测正常，成员所在网络到目标网站的连接仍可能失败。遇到 AI 服务异常时，也可以查看[服务商的官方事件](docs/operations.md#ai-官方状态采集)。[测量方法](docs/operations.md#更新周期与访问限制)
- **QQBot 告警**默认每 15 分钟巡检一次。同一探测配置连续失败至少三轮，且首尾跨过两个检测间隔后才提醒。全线故障合并通知，部分恢复后，尚未单独通知的故障线路重新计时。[设置告警](docs/operations.md#节点告警与-uk-自助登录)

## 开发与反馈

```sh
pnpm build
pnpm test
```

修改前端后请一并提交构建产物。浏览器回归、兼容性和性能检查见[开发指南](docs/development.md)。

[报告问题](https://github.com/DonsonHH/Kenxu-Portal/issues)时请附[源码版本](package.json)或[发布包版本](https://github.com/DonsonHH/Kenxu-Portal/releases)、复现步骤和脱敏截图。请勿公开个人订阅、私有 YAML、数据库或密钥。安全问题请先联系维护者确认私下报告方式。

由 [DonsonHH](https://github.com/DonsonHH) 维护，采用 [MIT 许可](LICENSE)。界面信息架构参考 [Xboard](https://github.com/cedar2025/Xboard)。[第三方许可](THIRD_PARTY_NOTICES.txt) · [服务标志说明](docs/provider-marks.md) · [交互约定](CONTEXT.md)
