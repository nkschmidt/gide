// Source-checkout adapter. Mode parsing and lifecycle are shared with installed builds.
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('./runtime.cjs');
const application = path.resolve(__dirname, '../../applications/electron');
const file = path.join(application, 'lib/runtime-development.json');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify({ version: 1, profiles: {
    desktop: { entry: require('electron'), args: [path.join(application, 'scripts/theia-electron-main.js')] },
    headless: { entry: 'headless-build/lib/backend/main.js' }
} }));
try { run(file, process.argv.slice(2)); }
catch(error) { console.error(`GIDE: ${error.message}\nBuild the application profiles with yarn --cwd applications/electron build:headless.`);process.exitCode=1; }
