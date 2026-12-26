# 预约取消演示

会员需要提前 720 分钟取消才免费，普通用户需要提前 1,440 分钟。恰好达到门槛也免费。已取消、已签到和已过预约时间的请求都会被拒绝。这个项目用合成数据计算取消报价，不写订单，不收费，也不连接外部服务。

## 在 EvaView 中核对

从仓库或 SDK 根目录执行下列命令，也可以打开 `examples/booking` 文件夹，选择「字段来源」。

```powershell
.\EvaView.exe --folder examples/booking --graph fields --case 2 --field Quote.free
.\EvaView.exe --folder examples/booking --graph fields --page failures --case 7
```

1. 先选第 2 例，点「是否免费」。右侧显示提前 720 分钟、会员身份为真，以及本次计算结果。点第 1 例，减少一分钟就会变成需付费。第 3、4 例分别是普通用户的 1,439 和 1,440 分钟。
2. 点「失败分支」，依次选择第 5、6、7 例。分钟数分别是未提供、显式空值和文本 `"720"`。三者都没有执行费用计算。第 8 例的状态不在允许范围内。
3. 第 9、10、11 例都通过了输入校验。点「预约状态」或「提前分钟」可以看到拒绝发生的规则和行号。
4. 看第 1、12、13 例的「预约备注」。没提供时读到 `None`，生成空字符串。提供文本时读到 `Some`，保留原文。显式的 `null` 会被拒绝。
5. 点右侧行号查看对应源码，按 Ctrl+5 返回。方向键上下切换案例，PgUp、PgDn 切换字段，F5 重新读取项目和记录。

## 运行和复现

```powershell
.\eva.exe check examples/booking/main.eva
.\eva.exe run examples/booking/main.eva
.\eva.exe inspect examples/booking --json
.\EvaView.exe --folder examples/booking --graph fields --case 7 --dump | Out-String
```

[main.eva](main.eva) 输出三个 JSON 结果。前两个请求分别得到 `free=false` 和 `free=true`。最后一个返回 `ok=false`，错误字段为 `minutes`，错误码为 `null`。

[types.eva](types.eva) 声明两种记录，[policy.eva](policy.eva) 实现解码和决策。[cases.eva](cases.eva) 保存 13 个输入，[zh-CN.eva](zh-CN.eva) 提供界面说明。[report.eva](report.eva) 将输入转为 JSON 再解码，用 `explain` 执行同一套策略，输出 [fields.json](fields.json)。

只有在信任项目源码时才运行生成器。下面的命令会替换示例的本地记录。自定义输出路径可追加在 `--` 后。

```powershell
.\eva.exe run --tools examples/booking/report.eva
```

EvaView 打开文件夹时不执行生成器。源码摘要或项目文件清单变化后，请重新生成记录并按 F5。每次增加或删除示例源码时也要同步生成器中的 `sources` 清单。记录含原始输入和实际返回值。分享前请用合成数据重新生成。

## English walkthrough

Open case 2 and choose `Quote.free`. The customer is a member and the request arrives exactly 720 minutes before the appointment, so cancellation is free. Case 1 is one minute short. Cases 5–8 fail input validation. Cases 9–11 pass validation but the policy refuses cancellation. Cases 12 and 13 distinguish an optional note from explicit null.

The [language guide](../../docs/records.md) covers record declarations, checked boundaries and field events. The [integration test](../../tests/aot/booking.cjs) regenerates the report in a temporary directory and checks the viewer against an independent oracle.
