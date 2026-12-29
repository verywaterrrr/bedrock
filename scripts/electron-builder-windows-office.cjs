const fs = require('node:fs');
const path = require('node:path');
const {build} = require('../package.json');

const runtime = path.join(__dirname, '../dist/windows-office');
for (const executable of ['python/python.exe', 'LibreOffice/program/soffice.exe']) {
  fs.accessSync(path.join(runtime, executable), fs.constants.R_OK);
}

module.exports = {
  ...build,
  npmRebuild: false,
  asarUnpack: [...build.asarUnpack, 'node_modules/@napi-rs/canvas-win32-x64-msvc/**'],
  win: {
    ...build.win,
    signAndEditExecutable: true,
    signExecutable: false,
    extraResources: [{from: runtime, to: 'office-runtime'}],
    extraFiles: [{
      from: path.join(runtime, 'LibreOffice/program'),
      to: '.',
      filter: ['concrt140.dll', 'msvcp140*.dll', 'vccorlib140.dll', 'vcruntime140*.dll'],
    }],
  },
};
