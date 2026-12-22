/** Build the Windows installer from the same audited player runtime as pack:win. */
import { Arch, build, Platform } from 'electron-builder';
import { copyFileSync, existsSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { distribute } from './distribute-win.mjs';
import { hashSourceFile } from './package-source.mjs';
import metadata from '../package.json' with { type: 'json' };

const { values } = parseArgs({ options: { 'output-root': { type: 'string' } } });
const outputRoot = realpathSync(resolve(values['output-root'] || '..'));
const name = `OverPitted-${metadata.version}-Windows-x64-Setup.exe`;
const installer = join(outputRoot, name);
const checksum = installer + '.sha256.txt';
if (existsSync(installer) || existsSync(checksum)) throw Error('Installer or checksum already exists.');

const report = await distribute({ outputRoot, stageOnly: true });
const output = join(report.stage, 'installer');
await build({
  targets: Platform.WINDOWS.createTarget('nsis', Arch.x64),
  prepackaged: dirname(report.executable),
  publish: 'never',
  config: {
    appId: metadata.build.appId,
    productName: metadata.build.productName,
    directories: { output },
    win: { icon: metadata.build.win.icon },
    nsis: {
      artifactName: name,
      oneClick: false,
      perMachine: false,
      allowElevation: false,
      allowToChangeInstallationDirectory: true,
      packElevateHelper: false,
      differentialPackage: false,
      deleteAppDataOnUninstall: false,
      runAfterFinish: false,
    },
  },
});
const source = join(output, name);
const hash = hashSourceFile(source);
copyFileSync(source, installer, 1);
if (hashSourceFile(installer) !== hash) throw Error('Installer copy failed SHA256 validation.');
writeFileSync(checksum, `${hash}  ${basename(installer)}\n`, { flag: 'wx' });
console.log(`Installer: ${installer}\nSHA256: ${hash}`);
