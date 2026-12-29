# 看懂两版程序从哪一步开始不同

[English](timeline.md) · [EvaView](evaview.md) · [迁移说明](migration.md)

## 跨编译器核对两份记录

在两版程序运行时分别保管好原始文件的 SHA-256。用 Windows 版 EvaScript 4.0 在本机读取两份完整的执行记录。

```powershell
.\eva.exe timeline compare old.json --pin $oldDigest --against new.json --against-pin $newDigest
```

命令先核验两份记录、初态和有序输入，再将旧 A 与新 A、旧 B 与新 B 逐步对照。只读检查的 `driverCalls` 为 0。校验失败时退出码为 3。对照成功时退出码为 0，自动验收还应检查顶层 `equal` 是否为真。

每一侧分别给出响应和状态有差异的时点数、首次差异和终点是否一致。`sameId`、`sameProgram`、`sameCompiler` 和 `sameBuild` 另行核对来源。终点重新相同也会保留中途的差异。`path` 按原键名和数字下标记录位置，空数组指整个值。对象先按左侧的键顺序查找，再检查右侧独有的键。`present: false` 表示字段缺失，和存在但值为 `null` 有别。超过 256 字节的 JSON 值或超过 120 字节的 UTF-8 键只显示摘要。输出可能含有业务数据。记录能说明哪一步发生变化，判断原因还要结合代码与输入。

运行 `node tests/aot/version-replay.cjs ./eva.exe` 可以实测计数器清零后终点重新相同的例子。追加 `--previous <可信旧编译器> --previous-sha256 <独立摘要> --evidence <新目录>` 会实际执行两版 718、719、720 的预约案例，逐一核对 180 个恢复位置。旧版需支持时间线 v1。跨版本可以只读对照，恢复时仍要使用对应编译器、源文件和输入。

## 先看结果，约一分钟

在 Windows x64 上核对离线包的独立 SHA-256，完整解压后双击根目录的 **OpenReplay.exe**。它会校验随包的 EvaView 和预约记录，直接打开第 14 笔。查看器不启动编译器、预约服务或项目入口。没有网络、数据库或模型依赖。

| 在 EvaView 里操作 | 观察到的事实 |
| --- | --- |
| 看第 14 笔的响应和「本步变化」 | 两边都重放了 P1 当初的成功回执。A 已记账 5 次，B 已记账 7 次。回执相同，当前状态仍不同。 |
| 点「上一关键步」到第 6 笔 | P3 申请 A 席。版本 A 拒绝，原因是满员。版本 B 提交成功。 |
| 再点一次到第 4 笔 | P1 提前 719 分钟申请取消。A 要求付费，B 取消成功并释放 A 席。 |
| 打开「静态定义」，查看 `notice` 和调用它的 `free?` | A 的会员门槛是 720 分钟，B 是 719 分钟。两边都用 `>=` 比较。 |
| 回第 14 笔，点「首次同输入」 | 跳到第 1 笔。这个按钮只查找最早相等的输入。判断回执来源还要核对请求键和记录。 |

「上一关键步」按进入状态分歧的时点、响应有差异且至少一边状态发生变化的时点导航。它不会判断因果。用左右键逐笔看，或直接点「响应首异」「状态首异」。滚轮翻页，点字段看完整 JSON，按 Esc 返回。`∅` 表示字段不存在。`null`、`false`、`""` 和字符串 `"null"` 各有独立含义。含点的键用 `["x.y"]`，嵌套字段用 `x.y`。大容器会合并展示，点开仍能查看原值。

这里有三类证据。回执表示该请求得到了什么回答，前后状态记录当时保存的数据，静态定义显示匹配源码中的可能调用关系。时间线没有采集执行分支，导出中的 `branchTrace` 为 `false`。确需逐行轨迹请另用[可视化调试](debug.md)。

## 只读查看和核验

以下命令从解压根目录运行。`719.sha256` 是构建时单独写出的记录摘要，启动器还内置了相同的摘要。请先独立验证整个 ZIP，或从可信渠道另取记录摘要。攻击者能一起改动的两份文件不能互相担保。

```powershell
$base = 'examples/timeline'
$record = "$base/719.record.json"
$pin = (Get-Content "$base/719.sha256" -Raw).Trim()
.\eva.exe timeline verify $record --pin $pin
.\EvaView.exe --timeline $record --pin $pin --project "$base/booking" --step 4 --definition 'free?'
.\OpenReplay.exe --dump | Out-String
```

`verify` 只读原始字节并重算内部一致性，成功时 `mode=recorded`、`driverCalls=0`。它无法证明写入文件的人诚实。也可把 `.json` 记录文件作为第一个参数交给 EvaView。若文件没有 `.json` 后缀，显式使用 `--timeline`。没有独立摘要时允许查看，源码定位关闭。提供了错误摘要会拒绝打开。`--project` 指向计划所在目录，只有清单中的源码内容完全匹配时才允许定位。修改或移走源码后仍可查阅原记录。

## 明确执行或恢复

下面的命令会编译并运行示例，只用于可信代码。每个 `-o` 都要使用新文件名。预约记录的起点是第 0 步。从 A 的第 6 笔恢复时，第 6 笔是锚点，第 7 到 14 笔共实际重算 8 次，输出包含 9 个时点。换成 `--side B` 仍使用 A 的快照，会在调用驱动前收到 `VERSION_MISMATCH`。

```powershell
.\eva.exe timeline resume "$base/booking/719.json" --record $record --pin $pin --side A --step 6 --snapshot "$base/719.A6.json" -o resumed-A6.json
.\eva.exe timeline run "$base/booking/718.json" -o run-718.json
.\eva.exe timeline run "$base/booking/719.json" -o run-719.json
.\eva.exe timeline run "$base/booking/720.json" -o run-720.json
```

718、720 两组的响应和状态都相同。719 组在第 4 至 7 笔的响应不同，第 4 至 14 笔的状态不同。源码仓库只保存计划和示例代码。若从源码构建，先按[原生编译手册](native.md)构建并解压 SDK，或通过 `timeline run` 自行生成记录。可用以下方式提取刚生成的某个时点，保存时不要丢失 `source`。示例使用进程刚返回的摘要，请在可信环境下另行保存。

```powershell
$info = .\eva.exe timeline run examples/timeline/counter/plan.json -o counter.json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Counter run failed' }
.\EvaView.exe --timeline counter.json --pin $info.sha256 --project examples/timeline/counter --step 1
$doc = Get-Content counter.json -Raw -Encoding UTF8 | ConvertFrom-Json
$point = $doc.B[1] | ConvertTo-Json -Depth 64 -Compress
[IO.File]::WriteAllText("$PWD/point.json", $point, [Text.UTF8Encoding]::new($false))
.\eva.exe timeline resume examples/timeline/counter/plan.json --record counter.json --pin $info.sha256 --side B --step 1 --snapshot point.json -o counter-tail.json
```

[计数器](../examples/timeline/counter/plan.json)从 8 开始。第 1 笔加 3，两版都答复 `accepted`，状态分别为 11 和 10。第 2 笔读取并清零，响应分别为 11 和 10，状态都回到 0。报告中的 `responseChanged` 和 `stateChanged` 分别比较两版同一步的值。

## 接入自己的项目

每版导出一个确定性的 `step`。参数是上一步 JSON 状态和本次输入，返回二元向量 `[下一状态 响应]`。每步完成后会按 JSON 读回状态，对象键为字符串。把时间、随机结果和外部事件作为输入传入。此模式适合纯业务逻辑，不访问网络、磁盘或数据库。运行受限的驱动仍应使用受信任的源码。

```eva
(fn step [state request]
  [(+ state request) "accepted"])
(export step)
```

```json
{
  "schema": "evascript.timeline-plan/v1",
  "initial": 8,
  "count": 1,
  "inputs": [{"step": 1, "request": 3}],
  "A": {"id": "原始版本", "entry": "a.eva", "files": ["a.eva"]},
  "B": {"id": "设置上限", "entry": "b.eva", "files": ["b.eva"]}
}
```

- 3.2 的 `timeline`、原生查看器和启动器支持 Windows x64。既有 Linux 与 WebAssembly 编译目标保持可用。
- `count` 为 0 至 512。输入从 1 连续编号，起点另计。每版列出 1 至 32 个文件，包括入口和所有项目模块。文件名为相对计划目录的 `.eva` 路径，最长 200 字符，使用英文数字、`-_.` 及 `/` 分隔符。每段不能以点开头或结尾。保留 `timeline-root.eva`。单文件上限 1 MiB。`id` 是 1 至 80 个 Unicode 字符的显示名，可用中文和空格，拒绝纯空格、控制字符和方向覆盖符。
- 时间线 JSON 文件限 4 MiB、262,144 个值、深度 64、每对象 4,096 个键。输出包含两边的全部状态和来源，可能比计划大很多。超限的输出会被拒绝。普通应用的 `std/json` 仍为 1 MiB 和 65,536 个值。驱动还有独立的执行、编译和资源限制。
- 恢复核对独立记录摘要、两版文件清单、编译器和实测程序摘要、初态、完整输入及前缀、侧别、步号、响应、状态及快照来源。保持 JSON 字段顺序和输入内容一致。相同业务状态不能跨版本或跨输入借用。末尾恢复只重建并核对镜像，`mode=verified-end`。记录不是权限凭据，可能含敏感业务数据，请按项目数据要求保存。
- 计划文件、报告和快照超过限制时可见 `TIMELINE_TOO_LARGE`、`TIMELINE_NODE_LIMIT`、`TIMELINE_DEPTH_LIMIT` 或 `TIMELINE_KEY_LIMIT`。如果三份初态和输入的最低体积已超出 4 MiB，生成报告前就会返回 `OUTPUT_TOO_LARGE`，业务调用为 0。运行后才确定超限时，返回 `OUTPUT_TOO_LARGE` 或 `OUTPUT_JSON_LIMIT` 并报告调用次数。
- 单侧源码连同生成的适配器、名称与长度字段需要装入 4 MiB 编译包。单个驱动内部的编译和执行各有 10 秒时间限制。命令行可以列出比源码查看器更大的模块。查看器的定位还受索引限制，包括每个源文件 512 KiB、两边合计 2 MiB、512 个函数、8,192 个使用点。超出范围仍可查看已核验的记录。
- `INPUT_COUNT_MISMATCH`、`INPUT_ORDER_MISMATCH` 给出首次异常的 `position`、`expected` 和 `actual`。验证拒绝时 `driverCalls=0`。若子进程中途失败、无法得知已调用次数，结果为 `null`。输出过大可能发生在执行之后。

## 只导入观测

`evascript.timeline-observations/v1` 只供 EvaView 浏览。顶层需要 `readOnly:true`、`title`、`provenance` 对象和 `rows`。每一行包含从 0 连续递增的 `step`、非负整数 `gameStep` 和 `tick`、`phase`、`input`、`A` 与 `B`。每边提供 `response` 和 `state`，状态包含 64 位小写十六进制 `sha256` 与 `metrics` 对象。没有回执使用 `null`。输入后与步末用两行保留，可共用 `gameStep`。支持 1 至 8,192 行，仍受上述 JSON 限制。外部状态摘要由记录提供者给出，查看器单独比较可读指标。超过行数时显示 `OBSERVATION_COUNT_LIMIT`。此格式不支持执行核验、恢复或源码定位。[英文契约与最小示例](timeline.md#observations)给出了完整结构。
