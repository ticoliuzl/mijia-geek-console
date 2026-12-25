# 米家极客版控制台

在电脑上查看、编辑米家中枢网关「极客版」自动化规则的本地控制台。你在对话里告诉 AI 助手想要什么自动化，AI 通过控制台查设备、写规则草稿；你在网页上实时看到每一步，确认后点「批准写入」才会写进网关。

- 规则画布：节点按触发、条件、动作着色，点击节点查看设备、属性和上下游，可以播放信号流向。
- 草稿对比：AI 修改已有规则时，新增、修改、删除的节点分别标出。
- 写入可控：在「设置」里选择逐条人工批准或自动批准；写入前用网关网页自带的校验器检查，覆盖或删除前自动备份原规则。
- 批量操作：AI 可以一次提交多条规则，你可以一次批准整批。
- 任意 AI 可用：提供命令行 `geekctl`、HTTP 接口和一份 Agent Skill。
- 外观：浅色、深色、空间光学、清透表镜四种主题，可与 8 种画面风格自由组合。空间光学是柔光场上悬浮的彩影玻璃面板；清透表镜是连续毛玻璃侧栏加安静的阅读卡片。两个玻璃主题都可以在外观里「降低透明度」。

> 这是非官方工具，依赖极客版网页的内部实现，网关固件或网页更新后可能需要适配。第一次写入前建议先在极客版里做一次备份。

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
| 主题（浅色 / 深色 / 空间光学 / 清透表镜）| 顶部「外观」或 `T` 循环切换 |
| 画面风格（8 种节点样式）| 顶部「外观」或 `S` 循环切换 |
| 批准方式、显示记录面板 | 「⚙ 设置」 |
| 显示 / 隐藏待确认与操作记录 | `R` |

### 批准写入

在「⚙ 设置」里选择：

- **逐条人工批准**（默认）：AI 提交的每项修改都显示在右侧「待确认」，点「批准写入」才执行。有多项待确认时，可以「批准 N 项」一次处理整批（校验未通过的不会被批准）。
- **自动批准**：修改通过规则校验后立即写入网关，页面顶部显示「自动批准」标记。校验未通过的仍留在待确认里。删除规则默认仍需人工确认，可在设置里改为也自动执行。

设置保存在本机 `config.local.json`，重启后保留。

### 记录面板

右侧的「待确认」和「操作记录」面板默认隐藏，在「⚙ 设置」里勾选「显示待确认与操作记录」或按 `R` 打开。未连接网关时面板会显示，方便输入登录码。默认情况下，出现新的待确认操作时面板会自动展开，可在设置里关闭；面板隐藏时，设置按钮上显示待确认数量，AI 的说明会在画布底部浮出提示。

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
node bin/geekctl.mjs propose rule.json       # 提交一条规则
node bin/geekctl.mjs propose-batch a.json b.json   # 一次提交多条规则
node bin/geekctl.mjs wait <待确认id...>       # 等待处理结果
```

`node bin/geekctl.mjs help` 查看全部命令。环境变量 `GEEK_URL` 指定控制台地址，`GEEK_FROM` 指定说明的署名（如 `Claude`）。

### 方式三：HTTP 接口

见 [skill/mijia-geek-console/references/http-api.md](skill/mijia-geek-console/references/http-api.md)。

## 许可证

[MIT](LICENSE)
