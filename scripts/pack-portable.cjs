const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const output = 'release/portable';
const environment = { ...process.env, OTA_OUTPUT_DIR: path.join(root, output) };
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, env: environment, shell: false, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
run(process.execPath, ['scripts/prepare-distribution.cjs']);
run(process.execPath, ['scripts/build-ota-helper.cjs']);
run(process.execPath, ['scripts/build-ui.cjs']);
run(process.execPath, ['scripts/make-icon.cjs']);
run(process.execPath, [path.join(root, 'node_modules', 'electron-builder', 'cli.js'), '--win', 'portable', '--x64', `--config.directories.output=${output}`]);
run(process.execPath, ['scripts/make-ota-manifest.cjs']);
