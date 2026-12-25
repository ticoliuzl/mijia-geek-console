# 极客版规则 JSON 格式

本文的字段来自网关网页自带的规则校验器和真实规则。标注「已验证」的节点类型在实际规则中用过并通过校验；其余类型只列出确认过的部分，用之前先读一条同类的现有规则核对。

提交前控制台会再跑一遍网页自带的校验器（`validation.validator`）和连线检查（`validation.linkProblems`），所以字段写错会在提交时被发现，不会写进网关。

## 规则

```json
{
  "id": "1766650000000",
  "cfg": {
    "id": "1766650000000",
    "userData": {
      "name": "回家自动化",
      "transform": { "x": 0, "y": 0, "scale": 1, "rotate": 0 },
      "lastUpdateTime": 1766650000000,
      "version": 0
    },
    "uiType": "test",
    "enable": false
  },
  "nodes": []
}
```

- `id` 是字符串，`cfg.id` 必须和它相同。新建规则用当前毫秒时间戳作 id（字符串）。
- 修改已有规则时保留原 `cfg`，只更新 `userData.lastUpdateTime`。
- `uiType` 沿用现有规则的值。

## 节点公共字段

```json
{
  "id": "homeLockOpen",
  "type": "deviceInput",
  "cfg": {
    "urn": "urn:miot-spec-v2:device:lock:0000A038:<型号>:1",
    "pos": { "x": 0, "y": 200, "width": 220, "height": 148 },
    "name": "deviceInput",
    "version": 1,
    "simplified": true
  },
  "props": {},
  "inputs": {},
  "outputs": { "output": ["homeDark.input"] }
}
```

- `id` 只能含英文字母和数字，同一规则内唯一。
- `cfg.version` 必须是整数。设备节点的 `cfg.urn` 取自设备列表里该设备的 `urn`。`cfg.name` 写成节点类型。
- `cfg.pos` 是画布坐标。建议触发在左（x≈0），条件居中（x≈300），动作在右（x≈620），同列节点 y 相隔 180。
- 连线写在**源节点**的 `outputs` 里：`"端口名": ["目标节点id.目标输入口", ...]`。目标节点的 `inputs` 里保留该输入口，值为 `null`。

## 取值规则（设备节点共用）

| dtype | 允许的 operator | v1 |
|---|---|---|
| `int` | `=` `!=` `>` `>=` `<` `<=` `between` `include` | 整数；`include` 时为整数数组；`between` 还要 `v2` |
| `float` | `>` `<` `between` | 数字 |
| `boolean` | `=` | `true` / `false` |
| `string` | `=` | 字符串 |

`dtype` 按 `geekctl spec` 里属性的 `format` 选：`bool` → `boolean`，`float` → `float`，`string` → `string`，其余整数格式（`uint8`、`int32` 等）→ `int`。枚举属性（有 `values`）一般用 `int` + `include`。

## 节点类型

### deviceInput：事件发生或状态更新（已验证）

触发节点，没有输入口。

属性变化触发：

```json
"props": { "did": "<人体存在传感器 did>", "siid": 2, "piid": 1, "preload": false, "dtype": "int", "operator": "include", "v1": [1] },
"inputs": {},
"outputs": { "output": [] }
```

事件触发，`arguments` 过滤事件参数（参数的 `piid` 指同一服务下的属性）：

```json
"props": {
  "did": "<门锁 did>", "siid": 2, "eiid": 1020,
  "arguments": [
    { "piid": 3, "dtype": "int", "operator": "include", "v1": [2] },
    { "piid": 6, "dtype": "int", "operator": "include", "v1": [2] }
  ]
}
```

### deviceGet：查询当前状态（已验证）

收到事件时查询属性，满足走 `output`，不满足走 `output2`。

```json
"props": { "did": "<人体传感器 did>", "siid": 2, "piid": 1005, "dtype": "float", "operator": "<", "v1": 50 },
"inputs": { "input": null },
"outputs": { "output": ["lightOn.trigger"], "output2": [] }
```

### deviceOutput：执行操作（已验证属性写入）

设置属性：

```json
"props": { "did": "<灯 did>", "siid": 2, "piid": 1, "value": true },
"inputs": { "trigger": null },
"outputs": { "output": [] }
```

调用动作：`props` 用 `aiid` 代替 `piid`，参数写在 `ins: [{ "piid": 1, "value": ... }]`。

### signalOr：当任一事件发生（已验证）

```json
"props": {},
"inputs": { "input0": null, "input1": null },
"outputs": { "output": [] }
```

需要更多输入时继续加 `input2`、`input3`……

### delay：延时

`props.timeout` 为毫秒整数。输入口 `input`，输出口 `output`。

### statusLast：状态维持了一段时间

`props.timeout` 为毫秒整数，输入口 `input`（接状态），输出口 `output`。

### timeRange：时间段

没有输入口，输出口 `output` 持续给出是否在时间段内。

```json
"props": {
  "start": { "hour": 22, "minute": 0, "second": 0 },
  "end": { "hour": 6, "minute": 0, "second": 0 },
  "filter": {}
},
"inputs": {},
"outputs": { "output": [] }
```

`filter` 可以为空，或二选一：`{ "day": [1,2,3,4,5] }`（0 是周日），`{ "inHoliday": false }`（工作日）。

### logicAnd / logicOr：满足全部 / 任一条件

输入口 `input0`、`input1`……接状态（值为 `null` 或布尔），输出口 `output`。

### condition：当-如果-就

输入口 `trigger`（事件）和 `condition`（状态），输出口 `met`、`unmet`。

### 其他类型

`alarmClock`（定时）、`onLoad`（本自动化启用时）、`logicNot`、`register`、`counter`、`onlyNTimes`、`loop`、`eventSequence`、`modeSwitch`、变量相关节点（`varGet`、`varChange`、`varSetNumber`、`varSetString`、`deviceInputSetVar`、`deviceGetSetVar`）、`nop`（文本注释）也受支持，但这里没有记录它们的字段。需要时请用户在极客版网页里搭一个样例，再用 `geekctl rule <id>` 读出来照着写。

## 完整示例：门外开锁且天黑时开灯

```json
{
  "id": "1766650000000",
  "cfg": { "id": "1766650000000", "userData": { "name": "回家自动化", "transform": { "x": 0, "y": 0, "scale": 1, "rotate": 0 }, "lastUpdateTime": 1766650000000, "version": 0 }, "uiType": "test", "enable": false },
  "nodes": [
    {
      "id": "homeLockOpen", "type": "deviceInput",
      "cfg": { "urn": "<门锁 urn>", "pos": { "x": 0, "y": 200, "width": 220, "height": 148 }, "name": "deviceInput", "version": 1, "simplified": true },
      "props": { "did": "<门锁 did>", "siid": 2, "eiid": 1020, "arguments": [
        { "piid": 3, "dtype": "int", "operator": "include", "v1": [2] },
        { "piid": 6, "dtype": "int", "operator": "include", "v1": [2] } ] },
      "inputs": {}, "outputs": { "output": ["homeDark.input"] }
    },
    {
      "id": "homeDark", "type": "deviceGet",
      "cfg": { "urn": "<人体传感器 urn>", "pos": { "x": 300, "y": 200, "width": 220, "height": 148 }, "name": "deviceGet", "version": 1, "simplified": true },
      "props": { "did": "<人体传感器 did>", "siid": 2, "piid": 1005, "dtype": "float", "operator": "<", "v1": 50 },
      "inputs": { "input": null }, "outputs": { "output": ["homeLightOn.trigger"], "output2": [] }
    },
    {
      "id": "homeLightOn", "type": "deviceOutput",
      "cfg": { "urn": "<灯 urn>", "pos": { "x": 620, "y": 200, "width": 220, "height": 148 }, "name": "deviceOutput", "version": 1, "simplified": true },
      "props": { "did": "<灯 did>", "siid": 2, "piid": 1, "value": true },
      "inputs": { "trigger": null }, "outputs": { "output": [] }
    }
  ]
}
```

示例里门锁「锁事件」的 `piid 3` 是锁动作（2 = 开锁），`piid 6` 是操作位置（2 = 门外）。不同型号的编号可能不同，以 `geekctl spec` 为准。
