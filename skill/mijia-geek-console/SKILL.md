---
name: mijia-geek-console
description: 读取、设计和修改米家中枢网关「极客版」自动化规则。用于用户想查看米家设备或自动化、新建或修改极客版规则（如"回家开灯""有人自动开灯"）、启用停用或删除规则、把规则画成流程图时。通过本机运行的米家极客版控制台操作；所有写入都要用户在网页上批准。
---

# 米家极客版控制台

你通过本机的控制台服务操作米家中枢网关的极客版规则。用户在浏览器里打开控制台网页，实时看到你的每一步：你写的说明、每次读取、你提交的规则草稿（画在画布上并标出改动）。

## 前提

- 控制台已启动：`node server.mjs <网关IP>`，默认地址 `http://127.0.0.1:8787`，用户已在网页上输入登录码。
- 先运行 `geekctl status`。`connected` 为 `false` 时，请用户在网页右上角输入米家 App 里的极客版登录码，不要自己猜登录码。
- 命令行：`node <仓库目录>/bin/geekctl.mjs <命令>`，下文简写为 `geekctl`。控制台不在默认地址时设置 `GEEK_URL`。设置 `GEEK_FROM` 可以改变网页上说明的署名（默认 `AI`）。
- 不能执行 shell 时，直接用 HTTP 接口，见 [references/http-api.md](references/http-api.md)。

## 安全规则

- 写入由用户控制。你提交的新建、覆盖、删除、启停都先进入「待确认」。用户在网页「设置」里选择批准方式：
  - `manual`（逐条人工批准）：用户点「批准写入」后才执行。
  - `auto`（自动批准）：通过校验后立即写入；校验失败的、以及默认情况下的删除，仍等用户处理。
  用 `geekctl settings` 查看当前方式，在动手前告诉用户。自动批准下提交就等于写入，所以要先在 `note` 里讲清楚要改什么。
- 不要修改批准方式，不要调用批准、拒绝接口。这些只能由用户在网页上操作。不要声称已经写入，直到 `geekctl wait` 返回 `done`。
- 覆盖已有规则前，先告诉用户会改什么。控制台会在写入前自动把原规则备份到 `rules/backup/`。
- 新规则默认 `cfg.enable: false`，让用户看过后自己启用。用户明确要求时才直接启用。
- 设备、属性、取值都要从 `geekctl devices` 和 `geekctl spec` 查到，不要编造 did、siid、piid 或取值。不确定的地方（比如开关的哪个键接了哪盏灯）问用户，或在说明里写明是假设。

## 工作流程

1. **说明你要做什么**：`geekctl note "收到需求：……。先查看门锁和走廊灯的能力。"` 每个关键步骤都写一条，用户靠它看进度。
2. **查现状**：`geekctl rules`、`geekctl rule <id>`、`geekctl devices [关键词]`。
3. **查设备能力**：`geekctl spec <did>`。输出里 `props` 的键是 `"siid.piid"`，`events` 的键是 `"siid.eiid"`，`actions` 的键是 `"siid.aiid"`；`values` 是枚举值到中文名的映射，`format` 决定 `dtype`。事件的参数在 `geekctl spec` 里看不到时，查同一服务下的属性：事件参数的 `piid` 指向这些属性。
4. **写规则 JSON**：格式见 [references/rule-format.md](references/rule-format.md)。修改已有规则时，从 `geekctl rule <id>` 的输出改起，保留 `id` 和 `cfg`，未改动的节点原样保留，这样画布能准确标出改动。
5. **讲清逻辑再提交**：用一条 `note` 写出触发、条件、动作，以及你做的假设。然后 `geekctl propose rule.json "更新「回家自动化」"`。
   - **新建规则**可以省略 `id` 和 `cfg`，写成 `{"name": "规则名", "nodes": [...]}`，控制台会分配不重复的 id，并默认停用（需要启用时加 `"enable": true`）。
   - **一次创建或修改多条规则**：每条写一个文件，或写成一个 JSON 数组，用 `geekctl propose-batch a.json b.json`。整批先全部检查格式，有一条错误就整批不提交；校验结果逐条返回。用户可以在网页上一次批准整批。
6. **看校验结果**：`propose` 输出里 `validation.ok` 为 `false` 时，按 `validation.validator.error` 和 `linkProblems` 修正后重新提交，并告诉用户旧草稿可以拒绝。
7. **等用户处理**：`geekctl wait <pendingId...> --timeout 600`，批量时把所有 id 一起传入。`done` 表示已写入；`rejected` 表示用户拒绝了，问用户要怎么改；`failed` 时把 `error` 告诉用户。
8. **可选**：`geekctl diagram rule <id>` 生成可分享的流程图，把网址给用户。`status` 里 `diagramAvailable` 为 `false` 时没有配置渲染器，跳过这一步。

## 常见需求的做法

- **事件触发**（开门、按键、有人移动）：`deviceInput` 节点。门锁开锁这类信息通常是事件参数，不是普通属性。
- **触发时再查一下当前状态**（天黑、灯当前是关的）：触发接 `deviceGet` 的 `input`，`deviceGet` 的 `output` 接动作。不满足时什么都不做就让 `output2` 为空数组。
- **只在某个时间段执行**：`timeRange` 没有输入口，它持续输出「是否在时间段内」的状态。把触发接到 `condition` 的 `trigger`，`timeRange.output` 接到 `condition` 的 `condition`，`condition.met` 接动作。用这类节点前，先在网页里看一条同类的现有规则，或请用户在极客版里搭一个样例再用 `geekctl rule` 读出来核对字段。
- **多个触发任选其一**：多个 `deviceInput` 接到同一个 `signalOr` 的 `input0`、`input1`……
- **延时关闭**：动作前接 `delay`，`props.timeout` 单位是毫秒。
- **一个条件同时控制多台设备**：同一个输出端口列出多个目标，如 `["a.trigger", "b.trigger"]`。

## 回复用户

用用户的语言，简短说明：规则做了什么、哪些是你的假设、草稿在网页上等待批准。批准完成后再说「已写入」，并提醒规则是否处于停用状态。
