import { fileURLToPath } from 'node:url';
import { buildSpeechAssets } from '../../packaging/speech/build-assets.cjs';
/**
 * This file can be edited to adjust the ESBuild build process.
 * To reset, delete this file and rerun theia build again.
 */
import { browserOptions, watch } from './gen-esbuild.browser.mjs';
import { nodeOptions } from './gen-esbuild.node.mjs';
import { frontendBranding } from '../../packaging/branding/frontend.cjs';

import esbuild from 'esbuild';

browserOptions.plugins.push(frontendBranding(fileURLToPath(new URL('./lib/frontend', import.meta.url))));

await buildSpeechAssets(fileURLToPath(new URL('./lib/frontend', import.meta.url)));
const browserContext = await esbuild.context(browserOptions);
const nodeContext = await esbuild.context(nodeOptions);


if (watch) {
    await Promise.all([
        browserContext.watch(),
        nodeContext.watch(),
    ]);
} else {
    try {
        await browserContext.rebuild();
        await browserContext.dispose();
        await nodeContext.rebuild();
        await nodeContext.dispose();
    } catch {
        process.exit(1);
    }
}
