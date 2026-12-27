import { frontendBranding } from '../../packaging/branding/frontend.cjs';
import { buildSpeechAssets } from '../../packaging/speech/build-assets.cjs';
/**
 * This file can be edited to adjust the ESBuild build process.
 * To reset, delete this file and rerun theia build again.
 */
import { browserOptions, watch } from './gen-esbuild.browser.mjs';
import { nodeOptions } from './gen-esbuild.node.mjs';
import { electronOptions } from './gen-esbuild.electron.mjs';
import esbuild from 'esbuild';
import { fileURLToPath } from 'node:url';
import { verifyExtensionBuild } from '../../packaging/verify-extension-build.cjs';

verifyExtensionBuild(fileURLToPath(new URL('.', import.meta.url)));

browserOptions.plugins.push(frontendBranding(fileURLToPath(new URL('./lib/frontend', import.meta.url))));

await buildSpeechAssets(fileURLToPath(new URL('./lib/frontend', import.meta.url)));
const browserContext = await esbuild.context(browserOptions);
const nodeContext = await esbuild.context(nodeOptions);
const electronContext = await esbuild.context(electronOptions);

if (watch) {
    await Promise.all([
        browserContext.watch(),
        nodeContext.watch(),
        electronContext.watch(),
    ]);
} else {
    try {
        await browserContext.rebuild();
        await browserContext.dispose();
        await nodeContext.rebuild();
        await nodeContext.dispose();
        await electronContext.rebuild();
        await electronContext.dispose();
    } catch {
        process.exit(1);
    }
}
