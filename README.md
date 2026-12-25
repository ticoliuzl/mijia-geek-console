# 米家极客版控制台

在电脑上查看、编辑米家中枢网关「极客版」自动化规则的本地控制台。你在对话里告诉 AI 助手想要什么自动化，AI 通过控制台查设备、写规则草稿；你在网页上实时看到每一步，确认后点「批准写入」才会写进网关。

- 规则画布：节点按触发、条件、动作着色，点击节点查看设备、属性和上下游，可以播放信号流向。
- 草稿对比：AI 修改已有规则时，新增、修改、删除的节点分别标出。
- 写入保护：所有写操作都要你在网页上批准；写入前用网关网页自带的校验器检查，覆盖或删除前自动备份原规则。
- 任意 AI 可用：提供命令行 `geekctl`、HTTP 接口和一份 Agent Skill。
- 8 种画面风格，深浅色主题；可导出可分享的流程图（可选）。

> 这是非官方工具，依赖极客版网页的内部实现，网关固件或网页更新后可能需要适配。第一次写入前建议先在极客版里做一次备份。

## 工作原理

极客版网页只通过一条加密的 WebSocket 和网关通信（用米家 App 里的登录码做密钥交换，之后的消息先压缩再加密）。控制台在后台用 Chrome 打开网关网页，借用网页自带的连接代码调用网关接口，因此不需要自己实现加密协议，登录码也不会保存。

## 环境要求

- Node.js 20 或更高版本
- 电脑上安装了 Google Chrome
- 电脑和中枢网关在同一个局域网

## 安装和启动

```bash
git clone https://github.com/ticoliuzl/mijia-geek-console.git
cd mijia-geek-console
npm install

node server.mjs <网关IP>          # 例如 node server.mjs 192.168.1.10
# 或者：MIJIA_GATEWAY=<网关IP> npm start
```

可选参数：`--port 8787` 换端口，`--show` 显示后台浏览器窗口（排查问题用）。

浏览器打开 <http://127.0.0.1:8787>，在右上角输入米家 App 里获取的极客版登录码。

网关 IP 可以在米家 App 的中枢网关设置里，或者路由器后台查到。

## 网页操作

| 操作 | 方式 |
|---|---|
| 查看规则或草稿 | 左侧列表点选 |
| 查看节点详情、只看上下游 | 点击节点；再点一次或按 `Esc` 取消 |
| 播放信号流向 | 「▶ 播放」或 `L` |
| 适应窗口 | `F` |
| 切换画面风格 | 顶部「画面风格」或 `S` |
| 深浅色主题 | `T` |
| 显示 / 隐藏待确认与操作记录 | 「📋 记录」或 `R` |

右侧面板默认收起。未连接网关、或出现新的待确认操作时会自动展开；收起时按钮上显示待确认数量，AI 的说明会在画布底部浮出提示。

## 让 AI 助手操作

### 方式一：Agent Skill（推荐）

`skill/mijia-geek-console/` 是一份标准的 Agent Skill，说明了操作流程、安全规则和规则 JSON 格式。把整个目录复制到你的 AI 工具的 skills 目录即可，例如：

- Claude Code：`~/.claude/skills/`
- Kiro：`~/.kiro/skills/`
- Codex 等其他支持 Agent Skills 的工具：对应的 skills 目录

不支持 skill 的 AI，把 `skill/mijia-geek-console/SKILL.md` 的内容贴进对话或系统提示即可。

### 方式二：命令行 geekctl

能执行 shell 命令的 AI 都可以直接用：

```bash
node bin/geekctl.mjs status                  # 连接状态
node bin/geekctl.mjs devices 门锁            # 查设备
node bin/geekctl.mjs spec <did>              # 设备属性、事件、动作
node bin/geekctl.mjs rule <id> > rule.json   # 导出规则
node bin/geekctl.mjs note "准备修改回家自动化"   # 在网页上显示说明
node bin/geekctl.mjs propose rule.json       # 提交草稿，等你批准
node bin/geekctl.mjs wait <待确认id>          # 等待批准结果
```

`node bin/geekctl.mjs help` 查看全部命令。环境变量 `GEEK_URL` 指定控制台地址，`GEEK_FROM` 指定说明的署名（如 `Claude`）。

### 方式三：HTTP 接口

见 [skill/mijia-geek-console/references/http-api.md](skill/mijia-geek-console/references/http-api.md)。

## 安全说明

- 控制台只监听 `127.0.0.1`，只接受本机请求，并拒绝非 JSON 的跨站请求。
- AI 只能直接调用 `get` 开头的只读接口。新建、覆盖、删除、启停规则都进入「待确认」，在网页上点「批准写入」后才执行。
- 「批准」接口本身是本机 HTTP 接口，技术上本机程序也能调用。Skill 明确禁止 AI 调用它；如果你让 AI 拥有不受限的 shell 权限，请留意它执行的命令。
- 覆盖、删除、启停已有规则前，原规则备份到 `rules/backup/`。
- `devices.json`、`rules/`、`diagrams/`、`config.local.json` 含个人数据或本机路径，已在 `.gitignore` 中排除。

## 流程图导出（可选）

「生成流程图」把当前规则或草稿生成一个可单独打开、可导出 PNG/SVG 的 HTML 页面，保存在 `diagrams/` 下，并沿用当前的画面风格。它需要一个兼容的 workflow 流程图渲染器命令行工具，通过以下任一方式配置路径：

```bash
export DIAGRAM_RENDERER=/path/to/renderer.mjs
```

或在项目根目录创建 `config.local.json`：

```json
{ "diagramRenderer": "/path/to/renderer.mjs" }
```

未配置时按钮不可用，其他功能不受影响。

## 目录结构

```
server.mjs        控制台服务：网页、HTTP 接口、待确认队列、备份
gateway.mjs       网关连接：后台浏览器加载极客版网页并调用接口
diagram.mjs       规则转流程图描述，调用渲染器
public/index.html 控制台网页
bin/geekctl.mjs   命令行客户端
skill/            给 AI 助手的 Agent Skill
```

## 许可证

[MIT](LICENSE)
