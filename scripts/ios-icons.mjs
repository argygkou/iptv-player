// `tauri ios init` fills the Xcode project's app icon with Tauri's own logo,
// so this copies ours over it. The icons in src-tauri/icons/ios come from
// branding/app-icon-ios.svg (see branding/README.md) and are named as Tauri's
// template names them.
//
//   node scripts/ios-icons.mjs     after `tauri ios init`
import { copyFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TAURI = join(dirname(fileURLToPath(import.meta.url)), '..', 'src-tauri');

export function copyIosIcons() {
  const from = join(TAURI, 'icons', 'ios');
  const to = join(TAURI, 'gen', 'apple', 'Assets.xcassets', 'AppIcon.appiconset');
  if (!existsSync(to)) {
    throw new Error(`${to} is missing: run \`tauri ios init\` first.`);
  }
  for (const file of readdirSync(from).filter((name) => name.endsWith('.png'))) {
    copyFileSync(join(from, file), join(to, file));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    copyIosIcons();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
