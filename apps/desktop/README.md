# DeepSeek Harness Pro Desktop

English | [中文](README.zh.md)

DeepSeek Harness Pro Desktop packages the official DeepSeek Harness Web profile in an Electron application for Apple Silicon Macs.

## Scope

The desktop application owns the Electron window, the bundled dsh child process, startup failures, and the macOS DMG. Agent, Session, Tool, Approval, persistence, profile, and WebUI behavior remains implemented by the official workspace packages.

The first desktop artifact targets macOS arm64. It contains an independent Node runtime and a materialized dsh dependency tree, so a target machine does not need Node.js, pnpm, Git, or a source checkout.

## Build and verify

Run these commands from the repository root after installing the workspace dependencies:

```sh
pnpm install
pnpm run build
pnpm run desktop:package:mac
pnpm run desktop:verify:artifact
```

The package command writes the DMG and its SHA-256 file under `apps/desktop/release/`. The artifact verifier checks the arm64 app, ad-hoc code signature, bundled Node and dsh entry point, WebUI failure page, third-party license files, DMG contents, and release provenance.

The packaged user journey uses the real app bundle and official WebUI with a loopback mock LLM server:

```sh
pnpm --filter @deepseek-ai/dsh-desktop test
pnpm --filter @deepseek-ai/dsh-desktop typecheck
pnpm --filter @deepseek-ai/dsh-desktop test:snapshot
pnpm --filter @deepseek-ai/dsh-desktop test:e2e
pnpm --filter @deepseek-ai/dsh-desktop test:e2e:real
```

The ordinary E2E tests do not store a real API key. `test:e2e:real` is an opt-in operator check that skips without `DEEPSEEK_API_KEY`; its result and the clean-machine distribution result are recorded separately in [the acceptance record](ACCEPTANCE.md).

## First launch on macOS

The DMG uses ad-hoc signing and is not Developer ID signed or notarized. A downloaded copy can therefore be blocked by Gatekeeper on first launch. Use the macOS System Settings → Privacy & Security → Open Anyway flow for this app.

Do not remove quarantine, disable Gatekeeper globally, or force-open an unexpected “App is damaged” or malware warning. The DMG includes the same Chinese guidance in `首次启动说明.html`.

## Runtime ownership

The Electron main process starts `dsh web` from read-only resources inside the app bundle. It accepts only a loopback readiness URL, loads the official WebUI, and owns the dsh process tree until shutdown. The packaged path never falls back to the development workspace or the system Node executable.

The app stores user data under `~/Library/Application Support/DeepSeek Harness Pro/`. The app bundle is read-only; settings, credentials, sessions, and workspace records live outside it and survive replacement installation.
