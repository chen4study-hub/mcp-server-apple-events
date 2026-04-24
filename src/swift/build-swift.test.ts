import { readFileSync } from 'node:fs';
import path from 'node:path';

const buildScriptPath = path.resolve(process.cwd(), 'scripts/build-swift.mjs');

describe('build-swift.mjs code signing', () => {
  const buildScript = readFileSync(buildScriptPath, 'utf8');

  it('signs binary with hardened runtime for macOS 26+ TCC compatibility', () => {
    expect(buildScript).toMatch(/codesign[\s\S]*?--options[\s\S]*?runtime/);
  });

  it('embeds Info.plist into binary via linker', () => {
    expect(buildScript).toMatch(/-Xlinker[\s\S]*?__info_plist/);
  });

  it('applies entitlements during code signing', () => {
    expect(buildScript).toMatch(/codesign[\s\S]*?--entitlements/);
  });
});

describe('build-swift.mjs toolchain resolution', () => {
  const buildScript = readFileSync(buildScriptPath, 'utf8');

  it('invokes swiftc via xcrun so SDK and toolchain stay consistent', () => {
    expect(buildScript).toMatch(/xcrun\s+(?:-sdk\s+macosx\s+)?swiftc/);
  });

  it('pins -target to macosx13.0 (lowest supported deployment)', () => {
    // Target triple may be built via a variable; just assert both the flag and
    // the deployment string are present in the script.
    expect(buildScript).toMatch(/-target/);
    expect(buildScript).toMatch(/apple-macosx13\.0/);
  });

  it('derives swift target arch from the host (process.arch)', () => {
    expect(buildScript).toMatch(/process\.arch/);
  });
});

describe('build-swift.mjs toolchain/SDK compatibility (issue #85)', () => {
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

  it('resolves signing identity from APPLE_SIGNING_IDENTITY env var', () => {
    expect(buildScript).toMatch(/APPLE_SIGNING_IDENTITY/);
  });

  it('auto-detects Developer ID Application and Apple Development certificates from keychain', () => {
    expect(buildScript).toMatch(/Developer ID Application/);
    expect(buildScript).toMatch(/Apple Development/);
    expect(buildScript).toMatch(/security find-identity/);
  });

  it('falls back to ad-hoc signing when no Developer ID is found', () => {
    expect(buildScript).toMatch(/resolveSigningIdentity/);
    // ad-hoc sentinel
    expect(buildScript).toMatch(/return\s+['"]-['"]/);
  });

  it('includes secure timestamp flag for Developer ID signatures', () => {
    expect(buildScript).toMatch(/--timestamp/);
    expect(buildScript).toMatch(/isAdHoc/);
  });

  it('builds arm64 slice with correct deployment target', () => {
    expect(buildScript).toMatch(/-target arm64-apple-macos11\.0/);
  });

  it('builds x86_64 slice with correct deployment target', () => {
    expect(buildScript).toMatch(/-target x86_64-apple-macos10\.15/);
  });

  it('merges slices into universal binary using lipo', () => {
    expect(buildScript).toMatch(/lipo -create -output/);
  });

  it('cleans up thin slice intermediates after lipo merge', () => {
    expect(buildScript).toMatch(/EventKitCLI-arm64/);
    expect(buildScript).toMatch(/EventKitCLI-x86_64/);
  });
});
