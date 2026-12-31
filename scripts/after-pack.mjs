import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

function escapeXmlText(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function updatePlistBundleName(plistXml, expectedBundleName) {
  const pattern = /(<key>CFBundleName<\/key>\s*<string>)([^<]*)(<\/string>)/g;
  const matches = [...plistXml.matchAll(pattern)];
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly one CFBundleName entry in Info.plist, found ${matches.length}.`,
    );
  }
  const escaped = escapeXmlText(expectedBundleName);
  const current = matches[0][2];
  if (current === escaped) {
    return { updated: plistXml, changed: false };
  }
  const updated = plistXml.replace(
    pattern,
    (_full, open, _value, close) => `${open}${escaped}${close}`,
  );
  return { updated, changed: true };
}

/**
 * Electron resolves macOS helper bundles from Info.plist's CFBundleName, while
 * electron-builder normalizes the .app and Helper bundle filenames to NFD for codesign.
 * When productName contains characters whose NFC and NFD forms differ (e.g. "ビ"),
 * APFS lookup fails and Electron crashes with SIGTRAP on launch. Align CFBundleName
 * with the actual NFD helper prefix before signing.
 */
export default async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin' && context.electronPlatformName !== 'mas') {
    return;
  }
  const appInfo = context.packager?.appInfo;
  const productFilename = appInfo?.productFilename;
  const helperPrefix = appInfo?.sanitizedProductName;
  if (typeof productFilename !== 'string' || !productFilename) {
    throw new Error('Missing packager.appInfo.productFilename in afterPack.');
  }
  if (typeof helperPrefix !== 'string' || !helperPrefix) {
    throw new Error('Missing packager.appInfo.sanitizedProductName in afterPack.');
  }

  const contentsDir = path.join(context.appOutDir, `${productFilename}.app`, 'Contents');
  const frameworksDir = path.join(contentsDir, 'Frameworks');
  const expectedHelperBundle = `${helperPrefix} Helper.app`;
  const frameworkEntries = await readdir(frameworksDir);
  if (!frameworkEntries.includes(expectedHelperBundle)) {
    throw new Error(
      `Expected helper bundle "${expectedHelperBundle}" in ${frameworksDir}, found: ${frameworkEntries.join(', ')}`,
    );
  }

  const infoPlistPath = path.join(contentsDir, 'Info.plist');
  const plistXml = await readFile(infoPlistPath, 'utf8');
  const { updated, changed } = updatePlistBundleName(plistXml, helperPrefix);
  if (changed) {
    await writeFile(infoPlistPath, updated, 'utf8');
  }
}
