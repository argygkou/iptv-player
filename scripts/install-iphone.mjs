// Builds the iPhone app and installs it on a paired iPhone, signed with the
// Apple ID that Xcode is signed in to. With a free Apple ID the app stops
// opening after 7 days; running this again after that renews it and keeps its
// data. Before that, Xcode signs with the same profile and the date stays.
//
//   npm run ios:install                  the only paired iPhone
//   npm run ios:install -- "My iPhone"   one of several, by name
//
// Needs Xcode, an Apple Development certificate (Xcode > Settings > Accounts >
// Manage Certificates), and an iPhone with Developer Mode on. Set APPLE_DEVELOPMENT_TEAM to choose
// between several teams.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { copyIosIcons } from './ios-icons.mjs';

const TAURI = join(dirname(fileURLToPath(import.meta.url)), '..', 'src-tauri');
const PROJECT = join(TAURI, 'gen', 'apple');

const read = (command, args, input) =>
  execFileSync(command, args, { encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });

/** The team of the Apple Development certificate, which is its subject's OU. */
function findTeam() {
  if (process.env.APPLE_DEVELOPMENT_TEAM) {
    return process.env.APPLE_DEVELOPMENT_TEAM;
  }
  let pem = '';
  try {
    pem = read('security', ['find-certificate', '-a', '-c', 'Apple Development', '-p']);
  } catch {
    // Reported below, like an empty list.
  }
  const certificates = pem.match(/-----BEGIN[^]+?-----END CERTIFICATE-----/g) ?? [];
  const teams = new Set(
    certificates
      .map((certificate) => read('openssl', ['x509', '-noout', '-subject'], certificate))
      .map((subject) => subject.match(/OU\s*=\s*([A-Z0-9]{10})/)?.[1])
      .filter(Boolean),
  );
  if (teams.size === 0) {
    throw new Error(
      'No Apple Development certificate. Create one in Xcode > Settings > Accounts: ' +
        'your team > Manage Certificates > + > Apple Development.',
    );
  }
  if (teams.size > 1) {
    throw new Error(
      `Several teams; set APPLE_DEVELOPMENT_TEAM to one of ${[...teams].join(', ')}.`,
    );
  }
  return [...teams][0];
}

/** iOS names phones with a curly apostrophe ("Anna’s iPhone"), which is hard to type. */
const plain = (name) => name?.replaceAll('’', "'");

function findIphone(name) {
  const dir = mkdtempSync(join(tmpdir(), 'iphone-'));
  try {
    const file = join(dir, 'devices.json');
    read('xcrun', ['devicectl', 'list', 'devices', '--json-output', file]);
    const paired = JSON.parse(readFileSync(file, 'utf8'))
      .result.devices.filter(
        (device) =>
          device.hardwareProperties?.deviceType === 'iPhone' &&
          // Simulators are listed as paired iPhones too.
          device.hardwareProperties.reality === 'physical' &&
          device.connectionProperties?.pairingState === 'paired',
      )
      .map((device) => ({ id: device.identifier, name: device.deviceProperties?.name }));
    const matching = name ? paired.filter((device) => plain(device.name) === plain(name)) : paired;
    if (matching.length !== 1) {
      const names = paired.map((device) => `"${device.name}"`).join(', ') || 'none';
      throw new Error(`Name one paired iPhone: npm run ios:install -- "<name>". Paired: ${names}.`);
    }
    return matching[0];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** When iOS stops opening the app, from the profile it was signed with. */
function expiry(ipa) {
  const profile = execFileSync('unzip', ['-p', ipa, 'Payload/*.app/embedded.mobileprovision']);
  const plist = read('security', ['cms', '-D'], profile);
  return new Date(plist.match(/<key>ExpirationDate<\/key>\s*<date>([^<]+)<\/date>/)[1]);
}

function main() {
  if (process.platform !== 'darwin') {
    throw new Error('iPhone apps can only be built on a Mac.');
  }
  // Both first, so a missing one is reported before the long build.
  const team = findTeam();
  const iphone = findIphone(process.argv[2]);
  const env = { ...process.env, APPLE_DEVELOPMENT_TEAM: team };
  const run = (command, args) => execFileSync(command, args, { cwd: TAURI, env, stdio: 'inherit' });

  // Generated from ios/project.yml, which may have changed, and the team.
  rmSync(PROJECT, { recursive: true, force: true });
  run('npx', ['tauri', 'ios', 'init']);
  copyIosIcons();
  run('npx', ['tauri', 'ios', 'build', '--export-method', 'debugging']);

  const output = join(PROJECT, 'build');
  const ipa = readdirSync(output, { recursive: true }).find((file) => file.endsWith('.ipa'));
  if (!ipa) {
    throw new Error(`The build left no .ipa in ${output}.`);
  }
  const path = join(output, ipa);
  run('xcrun', ['devicectl', 'device', 'install', 'app', '--device', iphone.id, path]);
  const until = expiry(path).toLocaleString();
  console.log(`Installed on ${iphone.name}. It opens until ${until}; run this again after that.`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
