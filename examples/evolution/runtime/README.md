# 同进程接管 WebAssembly 实例

[handoff.cjs](handoff.cjs) 用 Node 内置模块在两次同步业务调用之间更换实例。旧实例一直持有服务权。候选独立启动、恢复快照、逐字节读回，策略放行且源状态仍有效时才切换。失败时继续调用 `rt.run` 即可，无需从磁盘重启。

## 运行独立测试

从公开仓库根目录执行。第一个参数是 EvaScript 4.0 编译器，第二个可选参数是已存在的临时目录。省略时使用系统临时目录。

~~~powershell
node --unhandled-rejections=strict ./examples/evolution/runtime/handoff.test.cjs ./eva.exe
~~~

[测试](handoff.test.cjs) 在独占目录内生成两份合成 `.eva` 内核，用 `build --kernel --wasm` 编译。它以同步方式实例化真实 Wasm，输出一行 JSON，最后清理本次生成的四个文件及空目录。无网络、浏览器、应用数据或第三方依赖。

验证样例从数值 10 开始。旧版每步加 1，运行两步得到 12。在时刻 2 接管后，新版每步加 2，下一步得到 14。初始化、导入和释放各有一次输出被拦截，外部只收到时刻 1、2、3 的三次业务通知。另一路在五次候选失败后继续用旧版走到 15，再成功切换并走到 17。

## 适配器

下面的 `v1`、`v2` 是按测试内核接口编译的 `WebAssembly.Module`。`publish` 是宿主的同步输出函数，`policy` 是可选的同步策略。换用其他应用时，只需适配工厂、状态接口和导入函数。

~~~js
const {createHandoff} = require("./handoff.cjs");

function start(v1, v2, publish, policy) {
  const spec = (version, module) => ({
    id: "meter", schema: 1, version,
    create({emit}) {
      const vm = new WebAssembly.Instance(module, {host: {notify: emit}});
      vm.exports.main();
      return vm;
    }
  });
  const rt = createHandoff({
    initial: spec(1, v1),
    save(vm) {
      const address = vm.exports.save();
      return new Uint8Array(vm.exports.memory.buffer, address, 12);
    },
    restore(vm, bytes) {
      new Uint8Array(vm.exports.memory.buffer, 512, bytes.length).set(bytes);
      return vm.exports.restore(bytes.length) === 1;
    },
    tick: vm => vm.exports.tick(),
    identify: vm => ({id: "meter", schema: 1, version: vm.exports.version()}),
    dispose: vm => vm.exports.retire(),
    emit: publish,
    decide: policy
  });
  rt.run(vm => vm.exports.step());
  rt.run(vm => vm.exports.step());
  const approval = rt.token();
  const receipt = rt.swap(spec(2, v2), approval);
  return {rt, receipt};
}
~~~

- `initial` 也接受 `{id, schema, version, instance: oldVm}`。已有实例的导入由宿主负责静音。需要完整的输出门控时，初始实例和所有候选都用 `create({emit})`。
- `id` 为非空字符串，`schema` 为非空字符串或非负安全整数。两者必须与当前实例严格相等。`version` 为非负安全整数，候选必须更大。宿主应将这些值绑定到经核验的构建产物。
- `save(vm)` 必须无副作用，返回完整、确定性的 `Uint8Array`，含 Node Buffer。读取前后检查 `tick(vm)`，它必须是非负安全整数。快照不能为空，默认最大 64 MiB，可用 `maxBytes` 修改。共享缓冲区会被拒绝。
- `restore(vm, bytes)` 只接收导入副本，成功必须返回布尔值 `true`。候选的时刻和读回字节必须与源一致。适配器可用 `validate(vm, token)` 附加只读的业务验证，必须返回 `true`。
- `identify(vm)` 可选，返回实际 `{id, schema, version}`，导入前和每次读取时核对。没有该接口时，运行时只能验证宿主提供的元数据。直接传 Wasm 实例时检查导出的内存、表和全局变量是否共用。包装对象可提供 `unwrap(vm)` 返回底层 `WebAssembly.Instance`。不能重复交入已使用的实例。
- `decide({from, to, tick, bytes, sha256, generation, revision})` 可选，`from` 和 `to` 均为冻结的身份对象。策略只收到元数据，必须严格返回 `true`。内置条件先检查，策略通过后再读候选和源，拒绝期间的变更。
- `emit(...args)` 只在当前实例的 `rt.run` 内转发到宿主。传给工厂的 `emit` 在转发时返回 `true`，其他时候返回 `false`，不补发。把可能产生外部效果的导入全部接到这个入口。`dispose(vm)` 可选，成功后清理旧实例，失败后清理已接管所有权的候选。工厂抛错前自己分配的资源由工厂回收。

## 调用与回执

`rt.run(fn)` 在当前实例上执行 `fn(vm)` 并返回结果，异常向调用方传递。每次业务调用都会推进 `revision`，包括抛错和状态未变的调用。观察时刻与摘要用 `rt.token()`，它不推进版本。令牌包含 `id/schema/version/generation/revision/tick/bytes/sha256`，支持 JSON 往返。`generation` 从 0 开始，每次成功加 1，`revision` 随之归零。

`rt.swap(spec, expected)` 必须提供最近在该宿主上取得的令牌。准备阶段重入 `run` 或 `token` 会抛出 `busy`，重入 `swap` 会返回 `busy`。即使内层异常被捕获，外层接管也将取消。所有回调仅允许同步执行，不能返回 Promise、thenable 或生成器。

| 回执字段 | 含义 |
| --- | --- |
| `ok / code / phase` | 只有 `true / committed / commit` 表示引用已切换。拒绝时给出原因和阶段 |
| `attempt / to` | 顶层尝试序号与候选身份。重入未获序号，前置拒绝可能没有身份 |
| `before / after` | 切换前与切换后有效实例的令牌，读不到时为 `null`。拒绝后重新读取源实例 |
| `blocked` | 本次接管时两个实例被门控拦截的输出次数 |
| `release` | `disposed` 已调用清理，`gc` 交由宿主和垃圾回收，`none` 无可释放实例，`failed` 清理抛错或不同步 |

常见失败包括 `stale` 旧令牌或源已变、`identity/schema/version` 不兼容、`not-independent` 复用实例或可见资源、`restore` 导入拒绝、`clock/readback` 时刻或内容不符、`state` 业务校验失败、`policy` 策略拒绝、`busy` 重入、`async` 非同步回调、`exception` 适配器异常或 Wasm trap。回执不含原始快照或异常内容。释放发生在决定后，清理失败会单独记录，已提交的新实例继续服务。

## 边界

只在一个 JavaScript 执行线程的调用边界保持原子性。宿主必须独占实例和所有隐含的可变导入，保证读回、验证和策略函数只读，不可在异步任务或外部代码中继续操作旧引用。运行时无法发现未导出的共享资源，也无法撤销绕过 `emit` 的外部写入。它不会替业务操作去重、迁移不同格式、抢占死循环或处理进程崩溃。令牌用于检查当前宿主的内容和时序，不能替代对程序来源的验证。
