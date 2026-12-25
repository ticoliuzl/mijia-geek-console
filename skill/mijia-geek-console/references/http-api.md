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

| method | params |
|---|---|
| `setGraph` | `{id, nodes, cfg}`，新建或覆盖同 id 规则 |
| `deleteGraph` | `{id}` |
| `changeGraphConfig` | 完整的规则 `cfg`，改 `enable` 即启用 / 停用 |

请求体可以带 `title`（显示在待确认卡片上）和 `note`（补充说明）。

查询结果：`GET /api/pending/<id>?wait=<秒>`，最多等待 600 秒，期间状态变化就立即返回。`status` 取值：`pending`、`running`、`done`、`rejected`、`failed`（附 `error`）。

批准和拒绝只能由用户在网页上完成。接口 `POST /api/pending/<id>/approve|reject` 供网页使用，AI 不要调用它批准自己提交的操作。

## 流程图

`POST /api/diagram {"kind":"rule"|"pending","id":"…","preset":"classic"}` 返回 `{url}`，在控制台地址后拼上即可打开。需要 `diagramAvailable` 为 `true`。`preset` 可选：`classic`、`signal-flow`、`blueprint`、`editorial`、`sketch`、`pastel`、`playbook`、`notebook`。
