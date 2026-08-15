# 客户端 Context 部署类型面的分离

[English](2026-08-15-client-context-face-separation.md) | 中文

宿主端和客户端两个部署程序都会扩展 Cordis 的 `Context.sessions`，但它们暴露的运行时类型面不同。因此，客户端源码通过 `ctx.get('sessions')` 获取值，并在部署接缝处转换为 `ISessions`，不再声明会与宿主端冲突的全局属性类型。客户端聚合配置只对跨程序声明合并启用 `skipLibCheck`；每个源码程序仍然执行严格类型检查。

这样可以保留官方宿主端与客户端的部署拆分，不改变运行时行为，也不会放宽实现源码的类型检查。
