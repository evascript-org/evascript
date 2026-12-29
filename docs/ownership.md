# 局部对象与缓冲区所有权

日常代码仍然使用不可变值。编译器检查小型向量和映射的所有引用。若所有读取都能静态定位，编译器可把它们放进函数的局部槽位。原生后端使用栈帧，Wasm 使用局部变量。即使只读取部分字段，每个字段的初始化式也仍按顺序求值一次。

```eva
(fn total [x]
  (let [pair [x (+ x 1)]]
    (+ (get pair 0) (get pair 1))))
(print (total 20))
```

`eva build --stats tests/aot/lifetime.eva -o lifetime.exe` 会列出 `local-objects`、`local-fields`、`local-reads` 和 `escaping-objects`。这些是编译时的代码位置计数。检测到动态索引、作为值返回、捕获或不确定的作用域时，编译器可保留原有的堆分配。检查的候选字面量最多含 24 个子项，一个键值对占两项。常量池和已有的单字段投影另行计数。跟踪调试和意图查询保留可观测的原始对象。用 [`std/memory`](library.md#stdmemory) 读取运行时计数。

## 需要原地写入时

```eva
(import "std/buffer" :as buf)
(def packet
  (buf/with data 4
    (buf/write! data 0 42)
    (buf/borrow sample data
      (print (buf/size sample) (buf/read sample 0)))
    (buf/write! data 3 255)
    (buf/freeze data)))
(print (base64 packet))
```

`buf/with` 分配 0 到 4,194,304 字节的零填充缓冲区。长度只计算一次。`buf/read` 和 `buf/write!` 检查零起始索引，写入值必须是 0 到 255 的整数，写入成功返回这个字节。空缓冲区的大小为 0，没有可读写的下标。

- 第一个名字是唯一持有者。`buf/borrow` 创建词法作用域内的只读别名。借用可以嵌套，在最后一个借用结束前，持有者也只能读。
- 在持有者作用域末尾用 `buf/freeze` 返回不可变字节串。也可在末尾的 `if` 各分支分别返回。冻结复用原有存储。后续代码可正常传递这个字节串，包括通过任务通道传递。
- 可以直接返回计算结果。结果是立即值或早于当前缓冲区存在的值时，常规执行会回收该作用域的临时分配。新建的复合结果保留到普通回收点。跟踪日志、证据采集和尾跳有各自的生存期规则。
- 可写名字与借用都不能被当成普通值存入其他集合、作为函数参数或被闭包捕获。`task/spawn` 同样受此限制。可在任务内部单独创建新的缓冲区。

编译器在宏展开后检查这些边界。`eva check --json` 对违规程序返回 `E_OWNERSHIP` 与错误位置。索引、字节值和动态大小在运行时检查。计数器 `unique-buffers`、`read-borrows`、`frozen-buffers` 分别记录源程序中的创建、借用和冻结位置。这些规则的适用范围是脚本中的局部字面量和 `std/buffer`。自定义原生宿主与低层线性地址操作仍由编写者负责。

可运行 `eva run examples/buffer.eva` 和 `eva run tests/aot/buffer.eva`。`node tests/aot/lifetime.cjs ./eva.exe` 还会检查非法借用、运行时边界、跨任务传递和原生与 Wasm 的一致性。
