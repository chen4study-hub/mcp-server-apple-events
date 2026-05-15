import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// Use `execFile` with an argv array so paths containing shell metacharacters
// (spaces, `$`, backticks) reach the tool intact.
async function run(command, args, options = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, options);
    return { stdout: stdout ?? '', stderr: stderr ?? '' };
  } catch (error) {
    error.stdout = error.stdout ?? '';
    error.stderr = error.stderr ?? '';
    throw error;
  }
}

// macOS 26+ SDKs ship a Foundation.swiftinterface that older swiftc cannot
// parse, surfacing as `could not build module 'Foundation'` /
// `SDK is not supported by the compiler` (see issue #85). The vendored
// `event` package targets Swift 5.9+ but is compiled by the host's swiftc, so
// we still need the same minimum-version guard.
const MIN_SWIFT_MAJOR_FOR_MACOS_26 = 6;
const MIN_SWIFT_MINOR_FOR_MACOS_26 = 3;

async function getSwiftVersion() {
  try {
    const { stdout } = await run('xcrun', ['swiftc', '--version']);
    const match = stdout.match(/Apple Swift version (\d+)\.(\d+)(?:\.(\d+))?/);
    if (!match) return null;
    return {
      major: Number.parseInt(match[1], 10),
      minor: Number.parseInt(match[2], 10),
      raw: match[0].replace(/^Apple Swift version /, ''),
    };
  } catch {
    return null;
  }
}

async function getSdkVersion() {
  try {
    const { stdout } = await run('xcrun', ['--show-sdk-version']);
    const trimmed = stdout.trim();
    const [maj, min] = trimmed.split('.');
    return {
      major: Number.parseInt(maj, 10),
      minor: Number.parseInt(min ?? '0', 10),
      raw: trimmed,
    };
  } catch {
    return null;
  }
}

function isSdkTooNewForSwift(swift, sdk) {
  if (!swift || !sdk) return false;
  if (sdk.major < 26) return false;
  if (swift.major > MIN_SWIFT_MAJOR_FOR_MACOS_26) return false;
  if (swift.major < MIN_SWIFT_MAJOR_FOR_MACOS_26) return true;
  return swift.minor < MIN_SWIFT_MINOR_FOR_MACOS_26;
}

function printIncompatibilityRemediation(swift, sdk) {
  const swiftStr = swift ? swift.raw : 'unknown';
  const sdkStr = sdk ? sdk.raw : 'unknown';
  console.error(
    [
      '',
      `Error: Swift toolchain ${swiftStr} cannot build against the macOS ${sdkStr} SDK.`,
      `The macOS 26+ SDK requires Swift ${MIN_SWIFT_MAJOR_FOR_MACOS_26}.${MIN_SWIFT_MINOR_FOR_MACOS_26} or newer; older swiftc fails with`,
      `"could not build module 'Foundation'" because the SDK's Foundation.swiftinterface`,
      'uses availability markers older compilers do not understand.',
      '',
      'See: https://github.com/FradSer/mcp-server-apple-events/issues/85',
      '',
      'Fixes (pick one):',
      '  1. Install Xcode 26.x from the App Store (ships Swift 6.3+).',
      '  2. Update Command Line Tools to a version that ships Swift 6.3+:',
      '       softwareupdate --list',
      '       sudo softwareupdate -i "Command Line Tools for Xcode-<latest>"',
      '  3. If both Xcode and Command Line Tools are installed, point xcode-select',
      '     at the full Xcode that has the matching toolchain:',
      '       sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer',
      '',
    ].join('\n'),
  );
}

function looksLikeFoundationModuleMismatch(stderr) {
  if (!stderr) return false;
  return (
    /could not build module 'Foundation'/.test(stderr) ||
    /SDK is not supported by the compiler/.test(stderr) ||
    /module compiled with Swift [\d.]+ cannot be imported/.test(stderr)
  );
}

async function main() {
  console.log(
    'Building vendored `event` CLI (FradSer/event) for Apple Reminders MCP Server...',
  );

  if (process.platform !== 'darwin') {
    console.error('Error: This project requires macOS to compile `event`.');
    process.exit(1);
  }

  // Resolve paths relative to script location, not process.cwd()
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const projectRoot = path.resolve(__dirname, '..');
  const eventPackagePath = path.join(projectRoot, 'vendor', 'event');
  const eventPackageManifest = path.join(eventPackagePath, 'Package.swift');
  const binDir = path.join(projectRoot, 'bin');
  const outputFile = path.join(binDir, 'event');

  // Run the independent pre-flight checks (toolchain probe, manifest access,
  // bin dir creation) concurrently so `pnpm install`'s postinstall hook
  // doesn't serialise them.
  const [swift, sdk, manifestExists] = await Promise.all([
    getSwiftVersion(),
    getSdkVersion(),
    fs.access(eventPackageManifest).then(
      () => true,
      () => false,
    ),
    fs.mkdir(binDir, { recursive: true }),
  ]);

  if (!swift) {
    console.error('Error: Swift compiler (swiftc) not found via xcrun.');
    console.error(
      'Please install Xcode or Xcode Command Line Tools: xcode-select --install',
    );
    process.exit(1);
  }
  if (isSdkTooNewForSwift(swift, sdk)) {
    printIncompatibilityRemediation(swift, sdk);
    process.exit(1);
  }
  if (!manifestExists) {
    console.error(
      `Error: vendor/event/Package.swift not found at ${eventPackageManifest}`,
    );
    console.error(
      'The `event` source tree is vendored as a git submodule. Run:',
    );
    console.error('  git submodule update --init --recursive');
    process.exit(1);
  }

  console.log(
    `Compiling vendor/event in release mode (swift ${swift.raw}, sdk ${sdk?.raw ?? 'unknown'})...`,
  );

  try {
    const { stdout: buildOut, stderr: buildErr } = await run('swift', [
      'build',
      '-c',
      'release',
      '--package-path',
      eventPackagePath,
    ]);
    if (buildErr) {
      console.warn(`swift build warnings:\n${buildErr}`);
    }
    if (buildOut) {
      console.log(buildOut);
    }
  } catch (error) {
    console.error('Compilation failed!');
    const stderr = error?.stderr ?? '';
    if (looksLikeFoundationModuleMismatch(stderr)) {
      printIncompatibilityRemediation(swift, sdk);
    }
    console.error(error);
    process.exit(1);
  }

  // swift build emits `.build/<triple>/release/event` and a `.build/release`
  // symlink pointing at it. Prefer the symlink for portability across arches.
  const builtBinary = path.join(eventPackagePath, '.build', 'release', 'event');

  await fs.copyFile(builtBinary, outputFile);
  await fs.chmod(outputFile, '755');
  console.log(`Copied event binary to ${outputFile}.`);

  // --options runtime enables Hardened Runtime, required on macOS 26+ for
  // the TCC system to attribute Reminders/Calendar permission dialogs to the
  // host GUI app (e.g. Claude Desktop) that spawned the binary as a subprocess.
  // No entitlements file is needed: `event` carries no embedded Info.plist of
  // its own; the host process supplies the usage-description strings.
  try {
    const { stdout: csOut, stderr: csErr } = await run('codesign', [
      '--force',
      '--sign',
      '-',
      '--options',
      'runtime',
      outputFile,
    ]);
    if (csErr) {
      console.warn(`codesign warnings:\n${csErr}`);
    }
    if (csOut) {
      console.log(csOut);
    }
    console.log('Binary signed with hardened runtime.');
  } catch (error) {
    console.error('codesign failed!');
    console.error(error);
    process.exit(1);
  }

  console.log('event CLI build complete!');
}

main().catch((error) => {
  console.error(
    'An unexpected error occurred during the build process:',
    error,
  );
  process.exit(1);
});
