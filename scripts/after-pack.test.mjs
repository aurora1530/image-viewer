import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import afterPack, { updatePlistBundleName } from './after-pack.mjs';

const nfcName = 'ローカル画像ビューワー'.normalize('NFC');
const nfdName = 'ローカル画像ビューワー'.normalize('NFD');

function samplePlist(bundleName, executableName = nfdName) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
  <dict>
    <key>CFBundleDisplayName</key>
    <string>${nfcName}</string>
    <key>CFBundleExecutable</key>
    <string>${executableName}</string>
    <key>CFBundleName</key>
    <string>${bundleName}</string>
  </dict>
</plist>
`;
}

test('updatePlistBundleName aligns NFC CFBundleName to NFD without changing CFBundleDisplayName', () => {
  assert.notEqual(nfcName, nfdName);
  const { updated, changed } = updatePlistBundleName(samplePlist(nfcName), nfdName);
  assert.equal(changed, true);
  assert.match(updated, new RegExp(`<key>CFBundleName</key>\\s*<string>${nfdName}</string>`));
  assert.match(
    updated,
    new RegExp(`<key>CFBundleDisplayName</key>\\s*<string>${nfcName}</string>`),
  );
  const second = updatePlistBundleName(updated, nfdName);
  assert.equal(second.changed, false);
  assert.equal(second.updated, updated);
});

test('updatePlistBundleName escapes XML special characters and rejects missing CFBundleName', () => {
  const { updated } = updatePlistBundleName(samplePlist('App'), 'A & B <C>');
  assert.match(updated, /<key>CFBundleName<\/key>\s*<string>A &amp; B &lt;C&gt;<\/string>/);
  assert.throws(
    () => updatePlistBundleName('<plist><dict></dict></plist>', nfdName),
    /CFBundleName/,
  );
});

test('afterPack updates macOS Info.plist CFBundleName to match the NFD Helper bundle name', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'image-viewer-after-pack-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const contentsDir = path.join(root, `${nfdName}.app`, 'Contents');
  await mkdir(path.join(contentsDir, 'Frameworks', `${nfdName} Helper.app`), { recursive: true });
  const plistPath = path.join(contentsDir, 'Info.plist');
  await writeFile(plistPath, samplePlist(nfcName), 'utf8');

  await afterPack({
    electronPlatformName: 'darwin',
    appOutDir: root,
    packager: {
      appInfo: {
        productFilename: nfdName,
        sanitizedProductName: nfdName,
      },
    },
  });

  const written = await readFile(plistPath, 'utf8');
  assert.match(written, new RegExp(`<key>CFBundleName</key>\\s*<string>${nfdName}</string>`));
});

test('afterPack fails if the expected Helper bundle is missing', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'image-viewer-after-pack-missing-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const contentsDir = path.join(root, `${nfdName}.app`, 'Contents');
  await mkdir(path.join(contentsDir, 'Frameworks'), { recursive: true });
  await writeFile(path.join(contentsDir, 'Info.plist'), samplePlist(nfcName), 'utf8');

  await assert.rejects(
    afterPack({
      electronPlatformName: 'darwin',
      appOutDir: root,
      packager: {
        appInfo: {
          productFilename: nfdName,
          sanitizedProductName: nfdName,
        },
      },
    }),
    /Expected helper bundle/,
  );
});

test('afterPack is a no-op on non-macOS platforms', async () => {
  await afterPack({
    electronPlatformName: 'win32',
    appOutDir: '/nonexistent',
    packager: { appInfo: {} },
  });
});
