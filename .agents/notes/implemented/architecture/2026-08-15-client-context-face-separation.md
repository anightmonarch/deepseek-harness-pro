# Client Context deployment face separation

English | [中文](2026-08-15-client-context-face-separation.zh.md)

The host and client deployment programs both augment Cordis `Context.sessions`, but they expose different runtime faces. The client source therefore resolves the value through `ctx.get('sessions')` and casts it at the deployment seam to `ISessions` instead of declaring a conflicting global property type. The client aggregate enables `skipLibCheck` only for cross-program declaration merging; each source program remains strict-checked.

This keeps the official host/client split explicit without changing runtime behavior or weakening implementation type checking.
