# 并行任务与并发服务

Windows 与 Linux x64 控制台可以用 `std/parallel` 固定分片，或用 [`std/task`](tasks.md) 动态领取任务和传递消息。同时处理多个 HTTP 连接可通过 `std/http` 设置 `:workers`。Windows 使用工作线程，[Linux](targets.md) 采用多进程。两类监听器都要求控制台入口。Wasm 和桌面 UI 不能启动原生工作组。

## 取消、超时与任务测量

```eva
(import "std/parallel" :as par)
(fn price [n] (if (< n 0) (fail "negative input") (* n 8)))
(def group (par/run 2 price [3 -1 5] {:timeoutMs 500 :failFast false}))
(print (json group))
```

`:results` 与输入顺序一致，`:errors` 单独列出错误，`:cancelled`、`:timedOut` 分别统计取消和超时。检查 `:ok` 再使用整组结果。`par/cancel` 请求取消当前任务组，`par/checkpoint` 提供显式检查点。取消是协作式的，耗时原语需要先返回。[运行时指南](runtime.md)列出回收边界、等待时间与同机复测结果。用 `EvaView --folder examples/appointments --graph tasks` 可查看一份已采集的记录。

## 按输入顺序取回结果

```eva
(import "std/parallel" :as par)

(fn price [amount] (if (>= amount 50) amount (+ amount 8)))
(print (json (par/map 3 price [39 45 50 55])))
(print (json (par/try-map 2 (lambda [n] (/ 100 n)) [4 0 2 5])))
```

输出如下。除零只影响第二项。

```text
[47,53,50,55]
[{"ok":true,"value":25},{"ok":false,"error":"Division by zero"},{"ok":true,"value":50},{"ok":true,"value":20}]
```

在完整项目中运行[线程示例](../examples/parallel.eva)，可以看到每个任务对应的系统线程号。

```powershell
.\eva.exe run examples/parallel.eva
.\eva.exe build examples/parallel.eva -o bin/v4.0.0/Parallel.exe
.\bin\v4.0.0\Parallel.exe
```

### 标准库接口

| 调用 | 返回值与约定 |
| --- | --- |
| `(par/map workers f xs)` | 对向量或列表中每个元素调用一元函数，按原顺序返回向量。空输入得到 `[]` |
| `(par/try-map workers f xs)` | 每个结果为 `{:ok true :value x}` 或 `{:ok false :error message}`，保留成功的 `nil` 和 `false` |
| `(par/all workers tasks)` | 依次收集一组零参数函数的返回值，保留输入顺序 |
| `(par/try-all workers tasks)` | 与 `all` 相同，每项单独捕获普通运行时错误 |
| `(par/cpu-count)` | 系统报告的活动逻辑处理器数 |
| `(par/worker-count)` | 当前组的实际工作线程数，主线程返回 1 |
| `(par/worker-id)` | 当前组内从 0 开始的索引，主线程返回 0 |
| `(par/thread-id)` | 当前系统线程 ID，可用于诊断。线程结束后系统可能重用 ID |

`workers` 取 0 时自动选择逻辑处理器数与 8 的较小值。显式值为 1 至 32。实际数量还受任务数限制。调用期间主线程等待，所有工作线程退出后统一收集结果。`map` 和 `all` 遇到任务错误时按输入顺序报告第一个错误。`try-map` 和 `try-all` 捕获任务内部错误，参数、启动失败及主线程空间不足仍属于整组错误。嵌套启动工作组会报错。

### 数据、顺序与代价

下文以 Windows 线程为例。Linux 使用相同接口，每组的工作进程使用写时复制快照，结果通过匿名共享映射返回，父进程逐一等待并回收。

- 一次非空调用创建一组原生线程，全部创建成功后同时放行。组宽为 `w` 时，索引 `i` 的任务交给线程 `i % w`。同一线程处理其余间隔为 `w` 的任务。完成顺序不影响返回顺序，运行时间取决于最慢的一组。任务耗时差异大时，可先把工作拆成均匀批次。
- 每个线程共享生成的机器码，持有启动时数据的私有副本。输入值与捕获的环境沿用相同的相对地址。每个任务结束后只保留可从结果到达的对象，收集阶段将新增对象移回主线程。可以返回嵌套集合、字节、闭包和意图对象。没有可由任意用户脚本同时修改的共享堆。
- 计算任务禁止打印、文件读写、读取命令行、发起网络请求和启动监听器。把输入准备、输出与提交放在主线程。线程诊断函数可在任务和 HTTP 处理器内调用，意图查询阶段禁用这些观测。
- 单组最多 262,144 项。每个计算线程在主线程当前堆的基础上另有 16 MiB，其中 8 MiB 用于该线程累计结果和索引，另外 8 MiB 供每项计算复用。错误消息也占结果空间。主线程负责容纳最终合并结果。线性内存单份上限 128 MiB。复制和线程创建有固定开销，短小运算通常适合直接使用普通 `map`。
- 本版没有抢占式取消、跨组复用的通用线程池或共享可变对象。运行时错误保护覆盖 `fail`、除零、值分配越界等语言错误，不能处理系统异常、栈溢出、无限循环或操作系统终止进程。

## Windows HTTP 服务采用常驻工作线程

```eva
(import "std/http" :as http)
(import "std/router" :as web)
(import "std/parallel" :as par)

(fn who [request]
  (web/reply 200 {:worker (par/worker-id)
                  :workers (par/worker-count)
                  :thread (par/thread-id)}))
(http/serve {:port 8787 :workers 4 :max-clients 64 :idle-seconds 60} who)
```

工作线程随服务启动，直到服务停止才回收。主线程负责监听，只在接纳连接时选择工作线程。已有长连接不会迁移。一条连接内的请求按顺序处理。多条连接可以同时计算报价。业务处理器无需自己创建线程，也不能在其中再次调用 `par/map` 或 `http/serve`。

每个 HTTP 线程有自己的 Windows I/O 完成端口、连接槽位和约 8 MiB 请求工作区。不同连接之间可交错等待网络读写。同一线程上的处理器仍同步执行。阻塞操作会拖慢分到该线程的其他连接。应根据负载测量实际吞吐和尾延迟，避免按逻辑处理器数量盲目增加工作线程。

Windows v3.1 的工作区先保留地址范围，再按使用量提交内存。逻辑限额、进程私有提交量和工作集分别统计。请求结束后工作区可被下次请求复用。若服务配置了 `:sqlite-file`，每个线程在自己的连接上执行数据库操作，进程内写事务由同一个互斥量协调。多个进程仍通过 SQLite 文件锁协调。参阅[内存管理](runtime.md#committing-worker-memory)和[连接生命周期](storage.md#worker-connections)。

[运费服务](../examples/server/main.eva) 的第四个命令行参数可调节线程数。下面的命令启动 8 个线程，空闲 60 秒自动退出。总连接上限是 128。

```powershell
.\bin\v4.0.0\EvaLocal.exe 8787 0 60 8
```

配置、超时、错误响应和停止统计见 [HTTP 手册](http.md)。

## 从实现到验证

- [编译器](../compiler/src/pe.eva) 生成线程入口，将线程的线性内存基址置入 x64 的 R15 寄存器。每个工作线程有自己的错误恢复点。
- [线程组](../runtime/workers-windows.eva) 复制已初始化的 PE 数据、已缓存的参数和已使用的堆，协调创建、等待和释放。[并行运行时](../runtime/parallel.eva) 处理分工、结果图复制和错误收集。
- [监听器](../runtime/http-windows.eva) 按剩余额度和活动连接数分发新连接。[I/O 循环](../runtime/http-iocp.eva) 保证每个连接最多有一个挂起操作，收到完成通知后才复用槽位。关闭套接字后仍要等待未决操作完成，参见 Microsoft 的 [closesocket](https://learn.microsoft.com/en-us/windows/win32/api/winsock2/nf-winsock2-closesocket) 和 [GetQueuedCompletionStatus](https://learn.microsoft.com/en-us/windows/win32/api/ioapiset/nf-ioapiset-getqueuedcompletionstatus) 文档。
- `.\eva.exe run tests/aot/parallel.eva` 直接验证脚本语义。可选的 `node tests/aot/workers.cjs` 用独立客户端验证 37 条长连接的线程归属、错误分离、请求名额、续用上限与停止流程。测试程序在空 PATH 下启动编译器和本地服务。
