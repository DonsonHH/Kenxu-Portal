<div align="center">

<img src="docs/images/kenxu-mark.svg" width="68" height="68" alt="">

# Kenxu Portal

**自托管的个人订阅、流量统计与节点监测**

[领取订阅](docs/user-guide.md) · [自行部署](#本地运行) · [接入计量](docs/operations.md#节点计量与第三方中转) · [下载 v1.15.1](https://github.com/DonsonHH/Kenxu-Portal/releases/tag/v1.15.1)

</div>

Kenxu 适合与少数受邀成员共享线路。管理员维护一份配置，给每个人分配不同的线路和规则。成员只需导入一次个人订阅，以后更新原链接就能获取变更。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/v1.15-user-dark.png">
  <img src="docs/images/v1.15-user-light.png" alt="Kenxu 用户工作台，展示本月用量、线路可用性、用量趋势和各线路占比">
</picture>

<div align="center">

[管理后台](docs/images/v1.15-admin-light.png) · [手机工作台](docs/images/v1.15-mobile.png) · [分流规则](docs/images/v1.3-rules-admin.png) · [网站用量排行](docs/images/v1.7-usage-sites.png)

</div>

## 从哪里开始

| 你想做什么 | 第一步 | 完成后能看到什么 |
| --- | --- | --- |
| 已有账号，连接自己的设备 | [按设备安装和导入](docs/user-guide.md) | 客户端中出现授权线路，可切换并验证访问 |
| 用自己的服务器分发订阅 | [在本地跑通门户](#本地运行) | 一个私有管理端和一个独立的用户端 |
| 核对每个人的用量 | [注册节点与采集器](docs/operations.md#节点计量与第三方中转) | 按用户、日期和线路汇总的上传、下载记录 |
| 收到故障提醒 | [检查线路和登录助手](docs/operations.md#节点告警与-uk-自助登录) | 区分连接失败、采集延迟和需要重新登录的校园会话 |

<details>
<summary><strong>查看管理后台和手机界面</strong> · 预览均使用模拟数据</summary>

管理员从全站趋势进入个人用量详情，可按线路核对上传与下载，再查看网站排行和来源 IP。

![管理后台的账号、线路、用量和运行概况](docs/images/v1.15-admin-light.png)

手机工作台保留订阅、节点状态和使用文档三个常用入口。

<img src="docs/images/v1.15-mobile.png" width="320" alt="手机端本月用量与线路状态">

</details>

## 本地运行

准备 Git、**Node.js ≥ 22.13** 和 pnpm。SQLite 随 Node.js 提供。本地体验无需域名、机器人或真实节点。

```sh
git clone https://github.com/DonsonHH/Kenxu-Portal.git
cd Kenxu-Portal
pnpm install --frozen-lockfile
pnpm build
```

首次启动前，在交互终端创建管理员并导入[演示配置](docs/demo.yaml)。密码至少 12 位，输入时不回显。

```sh
pnpm admin create-admin owner
pnpm admin import docs/demo.yaml
pnpm start
```

1. 在 [管理端 · 4451](http://127.0.0.1:4451) 登录，创建普通账号并授权 `Demo` 线路。
2. 在 [用户端 · 4450](http://127.0.0.1:4450) 使用新账号登录，修改初始密码。使用新密码重新登录，进入「我的订阅」。
3. 下载 YAML，确认其中只包含授权线路。演示地址使用保留的 `.example` 域名，仅供检查分发流程，无法连接互联网。

> [!IMPORTANT]
> 首次体验请使用空数据目录。导入命令会替换当前配置源。已有站点请先[备份](docs/operations.md#备份升级与回退)，再从管理端「节点管理」更新自己的私有 YAML。

## 从本地体验到正式部署

公开用户端只负责登录和分发个人订阅。实际代理连接由节点或网关承载，管理端通过私有转发访问。

| 需要的能力 | 如何启用 |
| --- | --- |
| 对外提供订阅 | 参考 [环境配置](docs/operations.md#环境配置)，通过 HTTPS 发布用户端，保留管理端的回环监听 |
| 为成员分配规则 | 选择[继承、优先补充或独立方案](docs/operations.md#分流规则与个人分配)。保存前预览导出顺序，个人规则仍受授权限制 |
| 按人计量 | 给受管入口接入 [Xray 采集器](https://github.com/DonsonHH/my-ansible-playbooks/blob/master/docs/kenxu-meter.md)。仅导入 YAML 无法区分使用共享凭据的成员 |
| 分析网站用量 | 在受支持的节点上启用[连接分类](https://github.com/DonsonHH/my-ansible-playbooks/blob/master/docs/kenxu-flow-rollout.md)。网站排行独立于用量总账，分类字节不会重复累加 |
| 监测和告警 | [检测器](docs/operations.md#节点告警与-uk-自助登录)默认每 15 分钟检查线路。连续失败三轮才发 QQ 私信，全线异常合并为一条 Jetson 排查提示 |

**用户侧**支持 Clash Verge Rev、Clash Meta for Android、Stash 和 Shadowrocket。Shadowrocket 接收授权的 VLESS 节点，使用自己的路由设置。用户还可以对照[四家 AI 服务的官方事件](docs/operations.md#ai-官方状态采集)判断访问异常的范围。

**管理员侧**支持创建和停用账号、调整有效期与展示额度、重置订阅、审计操作和检查服务器资源。UK 校园登录依赖已配对的 Windows 助手和现有中转，默认不启用。

## 如何理解用量和状态

- **本月用量**按北京时间自然月合计上传与下载。默认的 100 GB 用于显示比例，不触发停用或限速。客户端卡片通常在更新远程订阅时刷新。
- **流量去向**按主域名合并，展示大于 10 MiB 的前十项。绕过受管入口的直连流量无法归入个人。访问元数据保留 30 天，用户只能查看自己的最近使用 IP 和估算地区。[查看计量与隐私说明](docs/operations.md#用量详情与来源归属170)
- **节点状态**反映检测主机经源节点访问测试站的结果。页面展示 HTTP 响应耗时，客户端所在网络仍会影响实际速度。[查看测量方法](docs/operations.md#更新周期与访问限制)

## 开发与维护

```sh
pnpm build
pnpm test
pnpm exec playwright install chromium
pnpm test:browser
pnpm audit --prod
```

浏览器检查使用临时数据库和模拟账号。前端源码修改后，请同时提交构建产物。检查入口、兼容性和性能测试见[开发指南](docs/development.md)。

提交 [Issue](https://github.com/DonsonHH/Kenxu-Portal/issues) 时请附版本、复现步骤和脱敏截图。**订阅链接等同访问凭据**，请勿公开私有 YAML、数据库、密钥或机器人配置。涉及安全问题请先联系维护者确认私下报告方式。

[运维手册](docs/operations.md) · [交互约定](CONTEXT.md) · [本版变更与验证](docs/review-portal-v1.15.1.md) · [历史版本](https://github.com/DonsonHH/Kenxu-Portal/releases)

由 [DonsonHH](https://github.com/DonsonHH) 维护，采用 [MIT 许可](LICENSE)。界面信息架构参考 [Xboard](https://github.com/cedar2025/Xboard)。另见[第三方库许可](THIRD_PARTY_NOTICES.txt)与[服务标志说明](docs/provider-marks.md)。
