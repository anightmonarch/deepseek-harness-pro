# Agent Note: RPC history 中的 Session 写入状态

Status: implemented

[English](2026-08-15-session-write-access-rpc.md) | 中文

## 问题

共享 Session 文件后，浏览器和桌面客户端必须区分“可以读取历史”和“可以写入历史”。返回占用状态不能恢复冷 Session、启动 Agent，也不能把普通历史读取变成写操作。

## 决定

RPC 错误词汇加入 `session-in-use`，携带 Session id 和写入界面（`web`、`desktop` 或 `unknown`）。Remote Agent 解析过程中抛出 `SessionWriteLeaseConflictError` 时映射为该错误，不改变 Session、Agent 或事件日志。

`session.history` 只在尾页增加 `writeAccess`。冷 Session 尾页在取得读取源后观察持久化后端；观察过程不取得或修复租约。旧分页不返回该字段，因为它们不是当前写入边界。当前进程已经 attached 的 Session 返回 `available`，因为自己的 live owner 不是外部冲突。尚未实现可选观察方法的旧后端或测试替身也返回 `available`；已经实现观察方法但读取失败时仍返回 `internal`。

## 考虑过的替代方案

**租约冲突统一返回 `internal`。** 不予采用，因为客户端无法区分“可以安全只读”和“宿主已损坏”，只能禁用全部历史或尝试必然冲突的写入。

**恢复冷 Session 来发现所有权。** 不予采用，因为 history 明确要求不启动 Agent，恢复动作会把读取副作用变成写入所有权。

**每个 history 分页都返回写入状态。** 不予采用，因为旧分页是不可变窗口，在其中重复当前所有权会让客户端误以为历史页是写入授权边界。只有尾页用于决定当前 composer 状态。

## 后果

客户端可以展示被占用的历史，同时禁用变更控件，并得到稳定的 owner 用于用户提示。RPC schema 与 TypeScript 联合会拒绝未知错误详情，新字段保持可选，因此兼容已有客户端。API 不承诺跨进程实时推送占用变化；客户端在重新获得焦点或需要最新写入判断时必须刷新尾页。
