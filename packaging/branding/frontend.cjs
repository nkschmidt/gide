'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

/** Shared by browser builds and the desktop frontend also served in headless mode. */
function frontendBranding(frontend) {
    return {
        name: 'gide-branding',
        setup(build) {
            build.onEnd(async result => {
                if (result.errors.length) return;
                await fs.mkdir(frontend, { recursive: true });
                await fs.copyFile(path.join(__dirname, 'favicon.ico'), path.join(frontend, 'favicon.ico'));
                const index = path.join(frontend, 'index.html');
                let html = await fs.readFile(index, 'utf8');
                if (!html.includes('rel="icon"')) html = html.replace('</head>', '  <link rel="icon" type="image/x-icon" href="./favicon.ico">\n</head>');
                await fs.writeFile(index, html);
            });
        }
    };
}
module.exports = { frontendBranding };
