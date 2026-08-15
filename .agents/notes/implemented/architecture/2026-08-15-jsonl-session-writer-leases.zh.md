# Agent Note: JSONL 按会话写入租约

Status: implemented

[English](2026-08-15-jsonl-session-writer-leases.md) | 中文

## 问题

Web profile 与未来桌面 profile 读取同一批持久化 Session 文件。只读历史请求可以在两个进程中同时执行，但同一 Session 的并行准备、修复或追加可能损坏追加式日志，或者让某个进程恢复出过期状态。

## 决定

JSONL 持久化后端在每个 Session 下的 `<session-directory>/.writer-leases/` 中拥有写入租约。所有者创建一个随机文件名的 `0600` 候选文件，记录界面来源（`web` 或 `desktop`）和 PID。候选文件 inode 的 `mtimeMs` 作为心跳；所有者每 2 秒在原 inode 上更新时间，不替换文件内容。Coordinator 在发布可写 Session 前取得租约，并由 live owner 持有；临时修复和无 owner 追加使用的租约在操作结束时释放，dispose 则在关闭后端前释放所有残留租约。

竞争者把心跳不超过 15 秒的候选视为活跃；即使心跳已过期，只要 PID 仍存在也视为活跃。只有心跳超过 15 秒且 PID 检查明确返回不存在时，才允许回收候选。无法解析或格式错误的记录、权限错误和无法确认的 PID 状态都保持占用。并行竞争者各自创建文件后按 token 字典序选出同一个最小 token；失败的 handle 只删除自己的 inode。`release()` 在 unlink 前比较持有 descriptor 的 inode 与当前路径，因此旧 handle 不能删除替代它的新租约。

`SessionPersistence.writeAccess()` 只观察租约，不取得或回收租约。Web bundle 重述 JSONL 配置，使用共享的 `$DSH_HOME/sessions` 根目录和 `owner: web`；后续桌面覆盖层使用同一根目录并设置 `owner: desktop`。没有配置 `writeLease` 的 profile 保持原有无租约行为，也不会创建租约目录。

## 考虑过的替代方案

**整个会话根目录使用一把全局锁。** 不予采用，因为互不相关的 Session 会互相阻塞，只读检查也会继承写锁的生命周期。

**使用固定锁文件并按年龄删除。** 不予采用，因为单凭年龄无法区分暂停但仍存活的进程和已经崩溃的进程，删除前者的锁会产生双写者。因此 PID 检查是恢复条件的第二部分，无法确认时必须保持保守占用。

**每次心跳都重命名或重写租约记录。** 不予采用，因为替换会改变 inode，旧 owner 的 release 可能与新 owner 竞争。更新持有的原 inode，才能明确 release 的所有权。

**把所有权放在 Electron 或 Web RPC 层。** 不予采用，因为 CLI、Web、桌面、修复流程和未来提供方都会需要第二套锁协议。JSONL 后端是能保护所有持久化写入路径的权威位置。

## 后果

Web 与桌面可以同时查看同一 Session 历史，但同一 Session 的所有写入由一个进程负责。不同 Session id 彼此独立。崩溃 owner 只有在同时满足 15 秒过期和 PID 明确不存在后才能恢复；当操作系统无法确认存活状态时，协议优先保证数据安全而不是自动恢复。该协议只保护启用租约配置的参与者；未启用配置、却写入同一 JSONL 根目录的旧 profile 或自定义 profile 不在保证范围内。

租约文件不包含 Session 内容。协议只适用于本地文件系统，存活判断对读取方是观察结果，但对本后端开始写入前的检查具有强制作用。当前先启用 Web profile；桌面所有权和面向用户的只读冲突响应属于后续集成层。
