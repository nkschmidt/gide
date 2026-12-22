const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

/** Fail before bundling: esbuild can otherwise keep an unresolved require inside try/catch as external. */
exports.verifyExtensionBuild = applicationDirectory => {
    const requireApplication = createRequire(path.join(applicationDirectory, 'package.json'));
    const application = requireApplication('./package.json');
    const entries = [];
    for (const name of Object.keys(application.dependencies || {})) {
        let manifest;
        try { manifest = JSON.parse(fs.readFileSync(requireApplication.resolve(`${name}/package.json`), 'utf8')); }
        catch (error) { if (error.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED') continue; throw error; }
        for (const extension of manifest.theiaExtensions || []) {
            for (const kind of ['frontend', 'backend', 'electronMain']) {
                if (!extension[kind]) continue;
                const entry = `${name}/${extension[kind]}`;
                try { requireApplication.resolve(entry); entries.push(entry); }
                catch { throw new Error(`Missing compiled ${kind} extension: ${entry}. Compile the extension before packaging.`); }
            }
        }
    }
    return entries;
};
if (require.main === module) {
    const entries = exports.verifyExtensionBuild(path.resolve(process.argv[2] || 'applications/electron'));
    console.log(`Verified ${entries.length} compiled extension entry points.`);
}
