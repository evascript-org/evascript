# 预约取消演示

会员需要提前 720 分钟取消才免费，普通用户需要提前 1,440 分钟。恰好达到门槛也免费。已取消、已签到和已过预约时间的请求都会被拒绝。这个项目用合成数据计算取消报价，不写订单，不收费，也不连接外部服务。

## 在第 15 行停下来

```powershell
.\EvaView.exe --folder examples/booking --graph debug --case 2 --step 24 --compare 1
.\eva.exe debug --at policy.eva:15 examples/booking/main.eva
```

1. 在「实时调试」窗口看右侧的 `719 >= 720 → false`。按 **→** 后，`decide` 的变量列表新增了 `free = false`。按 **←** 回看，再点「回到暂停位置」。回看不会再次执行程序。
2. 点「继续执行」，第二笔预约在同一判断停下，`720 >= 720 → true`。按 **F9** 清除暂停点，或在其他步骤设置新的暂停点。按 **F12** 看对应源码，**Ctrl+5** 回到调试。
3. 在「调试回放」窗口选择第 2 例的第 24 步，第 1 例作对照。观察 `minutes` 从 719 变为 720、`free` 从 `false` 变为 `true`。第 17 步进入 `window`，第 20 步选择会员分支，第 22 步绑定门槛。第 31 步可跳到输出字段。
4. 切换第 7 例，第 3 步拒绝文本 `"720"`。这次只执行 5 步，连 `decide` 都没有调用。第 10 例走过输入校验后才命中已签到分支。路径分开后窗口会停止对齐以后的变量。

实时调试从 [main.eva](main.eva) 开始，包含解码前后的调用。案例回放从 `cancel` 开始，两者的步号不同。只查看现有记录时，运行第一条命令即可。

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

[types.eva](types.eva) 声明两种记录，[policy.eva](policy.eva) 实现解码和决策。[cases.eva](cases.eva) 保存 13 个输入，[zh-CN.eva](zh-CN.eva) 提供界面说明。[report.eva](report.eva) 将输入转为 JSON 再解码，用 `trace` 为每个案例选择一次执行范围。编译器自动采集字段、局部变量和分支，生成器输出 [fields.json](fields.json)。

只有在信任项目源码时才运行生成器。下面的命令会替换示例的本地记录。自定义输出路径可追加在 `--` 后。

```powershell
.\eva.exe run --tools examples/booking/report.eva
```

EvaView 打开文件夹时不执行生成器。源码摘要或项目文件清单变化后，请重新生成记录并按 F5。每次增加或删除示例源码时也要同步生成器中的 `sources` 清单。记录含原始输入和实际返回值。分享前请用合成数据重新生成。

## English walkthrough

Run `eva debug --at policy.eva:15 examples/booking/main.eva` from the root to stop the program at the comparison. Step once to bind `free`. Continue to reach the next booking at the same point. The [debugging guide](../../docs/debug.md) covers the difference between a paused program and a recording.

Open case 2 and choose `Quote.free`. The customer is a member and the request arrives exactly 720 minutes before the appointment, so cancellation is free. Case 1 is one minute short. Cases 5–8 fail input validation. Cases 9–11 pass validation but the policy refuses cancellation. Cases 12 and 13 distinguish an optional note from explicit null.

The [language guide](../../docs/records.md) covers record declarations, checked boundaries and field events. The [integration test](../../tests/aot/booking.cjs) regenerates the report in a temporary directory and checks the viewer against an independent oracle.
