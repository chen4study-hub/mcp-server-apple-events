import { readFileSync } from 'node:fs';
import path from 'node:path';

const buildScriptPath = path.resolve(process.cwd(), 'scripts/build-event.mjs');

describe('build-event.mjs build pipeline', () => {
  const buildScript = readFileSync(buildScriptPath, 'utf8');

  it('builds the vendored event package via swift build -c release', () => {
    expect(buildScript).toMatch(
      /swift[\s\S]*?'build'[\s\S]*?'-c'[\s\S]*?'release'/,
    );
  });

  it('targets vendor/event via --package-path', () => {
    expect(buildScript).toMatch(/--package-path/);
    expect(buildScript).toMatch(/vendor[\s\S]{0,40}event/);
  });

  it('emits the binary at bin/event with executable permission', () => {
    expect(buildScript).toMatch(/path\.join\(\s*binDir\s*,\s*'event'\s*\)/);
    expect(buildScript).toMatch(/fs\.chmod\([\s\S]*?'755'/);
  });
});

describe('build-event.mjs code signing', () => {
  const buildScript = readFileSync(buildScriptPath, 'utf8');

  it('signs binary with hardened runtime for macOS 26+ TCC compatibility', () => {
    expect(buildScript).toMatch(/codesign[\s\S]*?--options[\s\S]*?runtime/);
  });

  it('does not pass --entitlements (event has no embedded Info.plist)', () => {
    expect(buildScript).not.toMatch(/--entitlements/);
  });
});

describe('build-event.mjs toolchain/SDK compatibility (issue #85)', () => {
  const buildScript = readFileSync(buildScriptPath, 'utf8');

  it('detects Swift toolchain older than macOS 26 SDK requires before compile', () => {
    expect(buildScript).toMatch(/Apple Swift version/);
    expect(buildScript).toMatch(/--show-sdk-version/);
  });

  it('surfaces actionable remediation when SDK is too new for the toolchain', () => {
    expect(buildScript).toMatch(/issues\/85/);
    expect(buildScript).toMatch(/xcode-select|Xcode|Command Line Tools/);
  });

  it('augments compile-failure output when stderr matches known Foundation incompat patterns', () => {
    expect(buildScript).toMatch(
      /could not build module 'Foundation'|SDK is not supported by the compiler/,
    );
  });
});

describe('build-event.mjs guardrails', () => {
  const buildScript = readFileSync(buildScriptPath, 'utf8');

  it('refuses to run on non-macOS platforms', () => {
    expect(buildScript).toMatch(/process\.platform[\s\S]*?darwin/);
  });

  it('prompts to initialize submodules when Package.swift is missing', () => {
    expect(buildScript).toMatch(/git submodule update --init/);
  });
});
