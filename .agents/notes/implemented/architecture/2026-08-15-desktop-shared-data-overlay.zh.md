# Agent Note：桌面端共享数据覆盖层

[English](2026-08-15-desktop-shared-data-overlay.md) | 中文

状态：已实现

## 问题

Electron 之前把私有 `DSH_HOME` 传给所有 provider，因此打包后的桌面端看不到 WebUI 的设置、凭据、会话和附件。

## 决策

桌面端继续隔离运行时 home、工作目录、日志和 Electron `HOME`。通过 `DSH_SHARED_*` 传入规范化绝对共享路径，并用 Cordis 覆盖层只替换设置、凭据、JSONL 会话和本地附件。JSONL 使用 desktop 写入租约所有者。

覆盖层作为 `runtime/dsh` 下的运行时资源，不放进用户数据目录。桌面进程显式接收覆盖层路径，Loader 表达式不自行推导路径。

## 结果

桌面端与 WebUI 共享四类数据，同时保留各自独立的运行时残留。会话写入租约继续保证单写入者。独立运行时构建必须包含 `shared-data.cordis.patch.yml`；当前仓库官方构建因既有的 `unrun` 缺失而单独阻断。
