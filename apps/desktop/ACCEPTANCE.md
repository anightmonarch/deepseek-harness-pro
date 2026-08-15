# DeepSeek Harness Pro Desktop Acceptance

English | [中文](ACCEPTANCE.zh.md)

## Scope

This record covers the Apple Silicon macOS desktop artifact built from the official DeepSeek Harness workspace at product commit `4631f13241146aabd6a889d008cc138e3c915292`.

## Local isolated acceptance

| Item | Result | Evidence |
|---|---|---|
| Official workspace build | Pass | `pnpm run build` with Node `v22.22.2` |
| Standalone dsh runtime | Pass | `build-desktop-runtime` starts the Web profile outside Electron |
| arm64 DMG packaging | Pass | `pnpm run desktop:package:mac` |
| App signature and artifact contents | Pass | `pnpm run desktop:verify:artifact` and `codesign --verify --deep --strict` |
| Chinese conversation and workspace selection | Pass | Packaged Electron E2E with a loopback mock provider |
| Credential redaction and file permissions | Pass | Mock E2E checks the `0700` home and `0600` credential file |
| Tool approval rejection and one-shot approval | Pass | Packaged Electron E2E checks the real sandbox escalation flow and file effect |
| Session recovery after relaunch | Pass | Packaged Electron E2E |
| App process and loopback shutdown | Pass | Packaged Electron E2E checks the origin after exit |
| Keyless UI copy | Pass | `pnpm --filter @deepseek-ai/dsh-desktop test:snapshot` |

## Artifact

- DMG: `DeepSeek-Harness-Pro-0.1.0-rc.1-macOS-arm64.dmg`
- SHA-256: `1e1723813db7da8fb0572e635bc76cebba62f04aaca54447a8938b0a4738612c`
- Host: Apple Silicon arm64, macOS `26.3.2` (`25D2150`)
- Signing: ad-hoc with Hardened Runtime; no Developer ID identity and no notarization

## Not executed

- `pnpm --filter @deepseek-ai/dsh-desktop test:e2e:real` skipped because `DEEPSEEK_API_KEY` is not configured in this environment. The command is available for an operator-run real-provider check and must not receive a committed key.
- Quarantine, DMG mounting, drag-to-Applications, first-launch Open Anyway, replacement installation, and uninstall were not executed. They require a separately authorized disposable installation target; this record does not claim clean-machine or other-user installation acceptance.
- A full `pnpm run hygiene` run remains blocked by pre-existing `rescope-vendor:check` findings outside the desktop change. The downstream hygiene checks relevant to the desktop package pass.
