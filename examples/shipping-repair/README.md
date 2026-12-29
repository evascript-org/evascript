# 运费 API · AI 自动修复实测

**模型第一轮修好了 2 条反例，却让 20 个原本正确的请求多收了运费。系统丢弃补丁，反馈两条新反例。第二轮通过全部 404 项检查。**

这次实测使用本机 Qwen3.5-4B，模型提交两份源码补丁，中途没有人工改代码。模型用时合计 1.984 秒，控制器总耗时 5.062 秒。时间包括初始检查、请求模型、重放和独立验收，不含下载权重、加载模型或事后的网络复核。

[两轮原始请求与回复](record/retry-trace.json) · [一次修好两处错误](record/trace.json) · [重复失败记录](record/rejected-trace.json) · [全部实验数据](record/trials.json) · [修复命令与限制](../../docs/repair.md)

## 先看一次自动重试

在 Windows x64 上[编译好 EvaScript](../../README.zh-CN.md#从源码开始)，从仓库根目录运行以下命令。

```powershell
.\eva.exe run --tools examples/shipping-repair/build.eva
.\bin\v3.6.0-preview.1\EvaRepair.exe
```

也可以打开 `bin/v3.6.0-preview.1/EvaRepair.html`。桌面版和离线页都展示已经采集的真实记录，操作界面不会触发推理。

1. 在“自动重试”中点击“查看第 1 轮”。普通用户消费 50 元，错误版多收了 8 元。模型把门槛统一改成 50 元，原来的 GET、POST 反例 #200、#201 都通过了。
2. 选择 #162 和 #199。会员消费 40 元或 49 元，本来应当免邮，第一轮两笔订单都要多付 8 元。独立检查发现 20 条新错误。系统保留原文件，反馈这两条新反例和被拒绝的修改。
3. 点击“查看第 2 轮”。模型回到初始代码，将普通用户的门槛从 51 改成 50，并保留会员门槛 40。重放两条原反例后，全量验收通过。
4. 切换“一轮修好”和“重复失败”。这两次测试从同一份含两处错误的项目开始，普通用户 40 至 49 元被意外免邮，会员刚好 40 元却没免邮。切换 #160、#162 和 #152 核对报价。

| 自动重试 | 原始版 | 第 1 轮，被拒绝 | 第 2 轮，通过 | 应收 |
| --- | ---: | ---: | ---: | ---: |
| #200 · GET，普通用户 50 元 | 8 | 0 | 0 | 0 |
| #162 · GET，会员 40 元 | 0 | 8 | 0 | 0 |
| #199 · POST，会员 49 元 | 0 | 8 | 0 | 0 |
| 全量错误数 | 2 | 20 | 0 | 0 |

以下三行按顺序摘自[原始输入和两份模型回复](record/retry-trace.json)。每行来自一份不同的文件。

```eva
  (let [fee (if (>= amount (if member 40 51)) 0 8)]
  (let [fee (if (>= amount 50) 0 8)]
  (let [fee (if (>= amount (if member 40 50)) 0 8)]
```

第二次请求中的源码摘要与原版相同。第一次失败的修改只作为反馈。两轮均由验证器单独执行 `eva replay --cases 200,201` 和 `eva review --approved … --all`。用独立保存的 v1.7 验证器复核时，两份候选都匹配原反例，逐项全量结果分别为 20 和 0 条违规。

## 在自己电脑上离线复核

下面三条命令创建新的错误项目并应用保存的模型回复，再调用本机验证器。目标目录必须是新的。三次都标记 `mode=fixture`、`modelCalls=0`，无需模型或在线账户。

```powershell
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/two retry
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/one recorded
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/stop rejected
```

| 实验 | 真实调用 | 录制耗时 | 结果 |
| --- | ---: | ---: | --- |
| [自动重试](record/retry.json) | 2 | 5.062 秒 | 原版错 2 条，丢弃新增 20 条错误的补丁，再修至 0 条 |
| [一轮修好](record/replies.json) | 1 | 32.203 秒 | 输入 11 条样本，AI 改了第 2、4 行。22 条反例重放全对，404 条全量检查通过 |
| [重复失败](record/rejected.json) | 2 | 5.250 秒 | 两次都把应收金额 0 和 8 对调。重放 22 条都符合，全量检查各错 382 条。保留原版 |

“重复失败”实验成功运行的含义是复现了拒绝。实际的修复结论在 `bin/stop/regression/trial/result.json`，其中 `accepted=false`。另外还有一套[手写的两轮测试](fixtures/two-rounds.json)，用于固定复现 22 → 2 → 0。它没有参与真实模型的成绩统计。

检查自动重试的原始凭据和实际服务。`$pin` 是审核人预先确认的运费批准摘要。正式使用应从提交者无权修改的位置取得验证器、批准快照和预期摘要。

```powershell
$pin = '88cb13c8676845da53b886c72c5aeaf8d4ed50b67ddba60d2c8dfd5d51244f29'
$checks = @('--approved','examples/shipping-guard/shipping.lock','--pin',$pin)
$case = 'bin/two/strict-regular'
$trial = Join-Path $case 'trial'
.\eva.exe replay @checks --root "$trial/round-1/project" --cases 200,201
.\eva.exe review @checks --root "$trial/round-1/project"
.\eva.exe review @checks --root "$trial/round-2/project"
node tests/aot/review.cjs .\eva.exe $trial "$case/original"
```

前三条分别返回 5、1、0。返回 5 表示只重放了选中的反例，不能放行。最后一条是可选的独立测试，使用 Node.js 启动已检查过的两份原生服务，按实际 HTTP 响应核对两组各 404 次请求。务必先检查陌生模型生成的代码，原生程序需要在合适的隔离环境中运行。

## 真正调用本机模型

使用与 `/v1/chat/completions` 和 JSON Schema 结构化输出兼容的本机服务。以下是实测采用的 [llama.cpp b13710](https://github.com/ggml-org/llama.cpp/releases/tag/b13710) 参数。自行下载并验证 [Qwen3.5-4B 的 Q4_K_M 权重](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/tree/e87f176479d0855a907a41277aca2f8ee7a09523)，从存有服务器和权重的目录启动。端口可以选择空闲的本机端口。测试使用 Windows x64 和 Vulkan，其他设备可按[服务器说明](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)调整后端。

```powershell
$model = 'Qwen3.5-4B-Q4_K_M'
$file = "$model.gguf"
if ((Get-FileHash $file).Hash -ne '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4') {
    throw 'Unexpected model digest'
}
$params = @('-m',$file,'--alias',$model,'--host','127.0.0.1','--port','18080',
            '-c','8192','-np','1','-ngl','99','--device','Vulkan0','-t','4',
            '--top-k','20','--min-p','0','--offline','--no-webui')
.\llama-server.exe @params --reasoning off
```

在仓库根目录另开 PowerShell。第一条用自动重试的起始项目，第二条用全部 13 项缺陷。实时推理可能提交不同的修改或无法修复。

```powershell
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/live-retry live Qwen3.5-4B-Q4_K_M 18080 strict-regular
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/live-suite suite Qwen3.5-4B-Q4_K_M 18080
```

要复现“一轮修好”的设置，在服务器终端先按 Ctrl+C 停止刚才的实例，保留同一个 `$params`，用下面的参数重新启动。

```powershell
.\llama-server.exe @params --reasoning on --reasoning-budget 1900 --reasoning-format deepseek
```

在仓库根目录运行下列命令。`pairs` 提示说明怎样读相邻订单的变化，要求同步门槛声明和计价逻辑。两种提示都在[实验程序](experiment.eva)中，没有给出正确门槛数字或参考实现。

```powershell
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/live-pairs live Qwen3.5-4B-Q4_K_M 18080 pairs
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/all-pairs suite Qwen3.5-4B-Q4_K_M 18080 pairs
```

[独立命令与请求协议](../../docs/repair.md)适用于其他已批准的项目。只对公开合成数据使用这项功能，确保源码和注释中没有敏感内容。模型服务没有获得运行命令、改动规则或写回原库的权限。收到的修改先限于一个模块，在新的试验目录验证。端口只允许本机回环地址，仍需信任提供服务的本机程序。

## 模型表现与范围

| 模型 | 提示和推理设置 | 修复数 | 通过率 | 模型调用 | 累计用时 |
| --- | --- | ---: | ---: | ---: | ---: |
| Qwen3-4B-Q4_K_M | 按身份分组，关闭推理 | 2/13 | 15.4% | 16 | 35.126 秒 |
| Qwen3.5-4B-Q4_K_M | 按身份分组，关闭推理 | 4/13 | 30.8% | 19 | 73.577 秒 |
| Qwen3.5-4B-Q4_K_M | 相邻变化提示，推理预算 1900 | 9/13 | 69.2% | 19 | 462.389 秒 |

在三组共 39 次运行中，15 次被判定修复成功。每次成功都另用 v1.7 验证器复核，并分别启动修复前后的原生服务，核对 12,120 个真实 HTTP 响应。同一个缺陷被不同配置修复会分别计数。

第三组未通过的四项包括 `both-groups`、`strict-member`、`half-price`、`currency`。其中第一项提交了重复的行号，其余三项最终都没能编译。通过的 `zero-order` 仍保留了多余的零元订单分支。符合已批准的行为不会自动保证代码简洁。

每个任务最多 3 轮。分母包含无改动、重复失败、超出预算、格式错误与编译失败。累计时间是各次控制器报告中的 `elapsedMs` 之和，含首次推理预热，不含模型加载和事后网络复核。第三组同时改变了提示和推理设置，无法据此单独判断哪一项带来差异。表中每个配置针对每项缺陷只跑一次。

主案例的提示调试另计，[记录](record/trials.json)包含全部 16 次独立尝试，15 次未通过，最后一次通过。它们使用了不同的采样、提示或重试逻辑。调试过程有人调整控制器和提示，每次运行中，模型提交的补丁均由系统原样处理。两个模型都在本机运行，原始权重来自 [Qwen3-4B](https://huggingface.co/Qwen/Qwen3-4B-GGUF) 与 [Qwen3.5-4B](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF)。公开的请求和回复摘要便于核对内容，不能单独证明模型身份。

这是同一个运费 API 的 13 个合成错误。主案例的声明和实现同时出错，其余 12 个[已有缺陷](../shipping-guard/fixtures/library.eva)保留了正确的门槛声明，模型能看到这些线索。检查范围是整数 0 至 100 元、两种会员身份以及 GET、POST 两种方法，共 404 个请求。报告对每个请求比较状态码与响应体。它没有验证其他路由、任意金额、安全性、并发时序或上线条件。遇到未决规则时，`eva repair` 返回 `needs_decision`，由人回答并重新批准，不能把模型的猜测当成授权。
