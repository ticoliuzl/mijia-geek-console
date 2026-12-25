# 控制台 HTTP 接口

地址默认 `http://127.0.0.1:8787`，只接受本机访问（`Host` 必须是 `127.0.0.1:<端口>` 或 `localhost:<端口>`）。所有 POST 请求必须带 `content-type: application/json`。

## 读取

| 请求 | 说明 |
|---|---|
| `GET /api/state` | 全部状态：`connected`、`devices`（did → 设备）、`rules`（规则配置列表）、`graphs`（id → `{id, nodes, cfg}`）、`pending`、`log`、`diagramAvailable` |
| `GET /api/spec?urn=<urn>` | 设备能力：`props`（键 `"siid.piid"`）、`events`（`"siid.eiid"`）、`actions`（`"siid.aiid"`），含中文名、`format`、`unit`、`values`、`range` |
| `POST /api/call {"method":"getXxx","params":{}}` | 以 `get` 开头的网关接口直接执行，返回 `{result}`。可用：`getDevList`、`getGraphList`、`getGraph {id}`、`getVarList`、`getVarScopeList`、`getVarValue`、`getVarConfig`、`getLog {num}`、`getBackupList`、`getBackupConfig` |
| `POST /api/refresh {}` | 重新读取设备和规则 |

## 展示给用户

| 请求 | 说明 |
|---|---|
| `POST /api/note {"text":"…","from":"AI"}` | 在网页操作记录里显示一条说明；右侧面板收起时以浮动提示显示 |
| `POST /api/focus {"kind":"rule"\|"pending","id":"…"}` | 画布切换到某条规则或草稿 |

## 修改（需要用户批准）

`POST /api/call`，`method` 不以 `get` 开头时不会执行，而是返回 `202` 和一条待确认项：

```json
{ "pending": { "id": "15", "status": "pending", "method": "setGraph", "title": "…", "isNew": false,
  "diff": { "added": [], "changed": [], "removed": [] },
  "validation": { "ok": true, "validator": { "ok": true }, "linkProblems": [] } } }
```

新建规则时 `setGraph` 的 params 可以省略 `id` 和 `cfg`，写成 `{name, nodes, enable?}`，控制台分配 id 并补齐默认配置（默认停用）。返回的 `pending.params.id` 就是新规则 id。

| method | params |
|---|---|
| `setGraph` | `{id, nodes, cfg}`，新建或覆盖同 id 规则 |
| `deleteGraph` | `{id}` |
| `changeGraphConfig` | 完整的规则 `cfg`，改 `enable` 即启用 / 停用 |

请求体可以带 `title`（显示在待确认卡片上）和 `note`（补充说明）。

### 批量提交

`POST /api/batch {"title":"…","items":[{"method":"setGraph","params":{…},"title":"…"}, …]}`，最多 50 项，`method` 默认 `setGraph`。整批先全部检查格式，任一项格式错误则整批不提交并返回 500；格式正确但未通过网关校验的项照常入队，`validation.ok` 为 `false`。返回 `202 {pending: [...], batchId, approvalMode}`。

### 查询结果

`GET /api/pending/<id>?wait=<秒>`，最多等待 600 秒，期间状态变化就立即返回。`status` 取值：`pending`（等待批准）、`queued`（已批准，排队写入）、`running`、`done`、`rejected`、`failed`（附 `error`）。`approvedBy` 为 `user` 或 `auto`。

### 批准方式

`GET /api/settings` 返回 `{approvalMode: "manual"|"auto", autoApproveDelete}`。提交接口的返回里也带 `approvalMode`。自动批准模式下，校验通过的操作提交后立即写入；校验未通过的，以及 `autoApproveDelete` 为 `false` 时的删除，仍需用户批准。

批准、拒绝和修改设置只能由用户在网页上完成。以下接口供网页使用，AI 不要调用：`POST /api/pending/<id>/approve|reject`、`POST /api/pending/approve-all|reject-all`、`POST /api/settings`。

## 流程图

`POST /api/diagram {"kind":"rule"|"pending","id":"…","preset":"classic"}` 返回 `{url}`，在控制台地址后拼上即可打开。需要 `diagramAvailable` 为 `true`。`preset` 可选：`classic`、`signal-flow`、`blueprint`、`editorial`、`sketch`、`pastel`、`playbook`、`notebook`。
