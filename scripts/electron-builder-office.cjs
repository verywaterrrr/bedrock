const fs = require('node:fs');
const path = require('node:path');
const {build} = require('../package.json');

const arch = process.env.BEDROCK_MAC_ARCH || 'arm64';
if (!['arm64', 'x64'].includes(arch)) throw Error('Choose the macOS arm64 or x64 build.');
const runtime = path.join(__dirname, arch === 'x64' ? '../dist/office-runtime-intel' : '../dist/office-runtime');
for (const executable of ['python/bin/python3.11', 'LibreOffice.app/Contents/MacOS/soffice']) {
  fs.accessSync(path.join(runtime, executable), fs.constants.X_OK);
}

module.exports = {
  ...build,
  asarUnpack: [...build.asarUnpack, `node_modules/@napi-rs/canvas-darwin-${arch}/**`],
  mac: {
    ...build.mac,
    target: [{target: 'dmg', arch: [arch]}],
    extraResources: [{from: runtime, to: 'office-runtime'}],
  },
};
