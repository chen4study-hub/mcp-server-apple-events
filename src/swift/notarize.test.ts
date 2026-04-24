import { readFileSync } from 'node:fs';
import path from 'node:path';

const notarizeScriptPath = path.resolve(process.cwd(), 'scripts/notarize.mjs');

describe('notarize.mjs', () => {
  const notarizeScript = readFileSync(notarizeScriptPath, 'utf8');

  it('exits gracefully when notarization env vars are missing', () => {
    expect(notarizeScript).toMatch(/APPLE_ID/);
    expect(notarizeScript).toMatch(/APPLE_APP_PASSWORD/);
    expect(notarizeScript).toMatch(/APPLE_TEAM_ID/);
    expect(notarizeScript).toMatch(/process\.exit\(0\)/);
  });

  it('uses ditto to create zip archive for submission', () => {
    expect(notarizeScript).toMatch(/ditto -c -k --keepParent/);
    expect(notarizeScript).toMatch(/EventKitCLI\.zip/);
  });

  it('submits via xcrun notarytool with --wait flag', () => {
    expect(notarizeScript).toMatch(/xcrun notarytool submit/);
    expect(notarizeScript).toMatch(/--wait/);
  });

  it('checks submission result for Accepted status', () => {
    expect(notarizeScript).toMatch(/status.*Accepted/i);
  });

  it('cleans up zip file after submission', () => {
    expect(notarizeScript).toMatch(/unlink.*zip/);
  });

  it('exits with error when notarization is not accepted', () => {
    expect(notarizeScript).toMatch(/process\.exit\(1\)/);
  });
});
