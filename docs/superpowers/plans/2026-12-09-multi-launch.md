# Multi Launch Reliability Implementation Plan

> **For agentic workers:** Inline execution in this session. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make in-app launches behave like direct folder launches, allow repeated launch and updates while instances are running, and package a portable Windows EXE.

**Architecture:** Reuse the game's normal per-user data location by default and keep isolated user directories as an opt-in. Track launch processes by executable path and verified PID, and remove running-instance gates from update scheduling while retaining duplicate-job protection.

**Tech Stack:** Electron, Node.js, PowerShell, node:test, electron-builder.

**Spec:** User-confirmed design in this conversation on 2026-12-09.

## Global Constraints

- Preserve all unrelated pre-existing workspace changes.
- Never delete existing instance-save folders or user records.
- Build the portable Windows executable and report the exact artifact.
- Distinguish test/build verification from interactive game runtime verification.

---

### Task 1: Lock desired launch and update behavior

**Files:**
- Modify: `tests/launch-plan.test.cjs`
- Modify: `tests/auto-update.test.cjs`
- Modify: `tests/electron-package-actions.test.cjs`

- [ ] Assert the multi-launch default does not pass `-SaveToUserDir` and opt-in isolated storage still does.
- [ ] Assert a package with a running instance remains eligible for automatic update; a package with an active update job remains busy.
- [ ] Assert the multi-launch modal initializes isolated storage as disabled.

### Task 2: Align launch behavior with direct folder starts

**Files:**
- Modify: `ui/app.js`
- Modify: `electron/launch-plan.cjs`
- Modify: `electron/main.cjs`

- [ ] Default and reset the independent-save option to false.
- [ ] Continue accepting explicit true and keep each isolated save directory persistent.
- [ ] Permit repeated normal and multi-launch calls for the same package.

### Task 3: Permit updates while game instances run

**Files:**
- Modify: `electron/main.cjs`
- Modify: `tests/auto-update.test.cjs`

- [ ] Remove running-instance checks from manual SVN update, rollback, and queued update execution.
- [ ] Keep duplicate SVN task protection and existing file replacement error reporting.
- [ ] Do not mark a package busy only because its game process is running.

### Task 4: Verify and package

**Files:**
- Build: `release/portable/PackageLauncher-0.2.12.exe` and OTA manifest outputs

- [ ] Run focused multi-launch/update tests.
- [ ] Run `npm.cmd run check`.
- [ ] Run `npm.cmd run pack:portable` with workspace-local temporary/cache paths if the default Windows cache fails.
- [ ] Verify the EXE and generated manifest exist and match their recorded hash.
