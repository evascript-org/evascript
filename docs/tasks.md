# 并发任务和通道

Windows 和 Linux x64 控制台程序可以在一组任务内分配工作、传递数据，并按提交顺序收集结果。运行 `eva run examples/tasks.eva` 可查看一个生产者和一个消费者。整组共享同一个等待期限。

```eva
(import "std/task" :as t)

(def jobs [(t/spawn (t/send 0 {:name "稻米" :count 21}))
           (t/spawn (* 2 (get (get (t/receive 0) :value) :count)))])
(def report (t/await-all 2 jobs {:channels [1] :timeoutMs 1000}))
(print (json (t/checked report)))
```

`t/spawn` 是生成零参数函数的卫生宏。创建任务时捕获词法环境，到 `t/await-all` 才执行。每次等待创建一组有上限的工作线程或工作进程，全部结束后释放。每个空闲成员从同一计数器领取下一项。领取与完成的次序由系统调度决定。不要将工作编号用作随机种子。需要可重复结果时以输入索引独立计算，并在汇合后按输入顺序合并。

## 调用和错误

- `(t/run workers f items options)` 用一元函数处理集合。`(t/await-all workers jobs options)` 运行零参数函数。工作数可为 1 至 32，0 自动选择，最多使用 8 个逻辑核。每组上限 16,384 项。不得在工作组内另建工作组。
- `(t/checked report)` 返回值向量。有错误时按输入顺序抛出第一条实际任务错误，仅在没有其他错误时报告取消或超时。`(t/map-ordered workers f items)` 相当于开启 `:failFast` 并检查结果。
- 原始报告沿用 [`std/parallel`](parallel.md) 的 `:ok`、`:results`、`:errors`、`:cancelled` 和 `:timedOut`。每项含 `:index`、`:worker`、`:started`、`:status`、`:value`、`:error`、`:runUs`、`:waitUs`、分配与回收字节数和回收次数。
- `(t/id)` 是零起始输入索引。`(t/worker)` 是组内工作编号。`(t/width)` 返回实际工作数。`(t/thread-id)` 仅供诊断。
- `{:failFast true}` 让实际任务错误请求取消同组任务。`{:cancelled true}` 在启动前标记取消。`(t/cancel)` 从组内请求取消。`(t/checkpoint)` 显式检查取消与超时。取消是协作式的，进行中的原语可能继续运行到下一检查点。各组相互独立。

## 有界 FIFO

`:channels` 为容量向量，按零起始下标标识通道。最多 16 条，每条至少一格，总计最多 4096 格。通道仅在本组任务内有效。每格可传输最多 4096 字节的编码数据，每个节点占 8 字节头部，字符串和字节串另占内容长度，浮点数另占 8 字节。支持最多 32 层嵌套，闭包与意图对象不允许跨通道传递。消息复制完成才发布。队列的先后顺序以实际入队为准。

| 调用 | 行为 |
| --- | --- |
| `(t/send id x)` | 等待可用空间，返回 `:sent` 或 `:closed` |
| `(t/try-send id x)` | 没有空间时立即返回 `:full` |
| `(t/receive id)` | 等待消息，成功返回 `{:ok true :status :received :value x}`。关闭且排空后返回 `{:ok false :status :closed :value nil}` |
| `(t/try-receive id)` | 空且仍开放时返回 `{:ok false :status :empty :value nil}` |
| `(t/close id)` | 首次关闭返回 `true`，再次关闭返回 `false`，已有数据仍可读 |

发送者与接收者如果需要相互等待，必须有足够的工作成员同时运行。等待占用当前成员。含通道的组默认在 5000 毫秒后超时，必须给出 1 至 300000 之间的 `:timeoutMs`。无通道时默认 0 表示不设期限。系统会在等待中检查期限和取消。超时、发送失败与收到 `nil` 是三种独立结果。任务内禁止文件和网络等外部副作用，提交操作应由主线程在检查结果后完成。
