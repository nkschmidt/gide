const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');
async function buildSpeechAssets(frontend) {
    const source = path.resolve(__dirname, '../../theia-extensions/product/src/browser/speech');
    const output = path.join(frontend, 'speech');
    await fs.mkdir(path.join(output, 'wasm'), { recursive: true });
    const vad = await fs.readFile(path.join(__dirname, 'assets/silero-v5.onnx'));
    if (require('node:crypto').createHash('sha256').update(vad).digest('hex') !== '2623a2953f6ff3d2c1e61740c6cdb7168133479b267dfef114a4a3cc5bdd788f') throw new Error('Speech detector integrity check failed.');
    await fs.writeFile(path.join(output, 'silero-v5.onnx'), vad);
    await fs.copyFile(path.join(__dirname, 'assets/LICENSE.silero.txt'), path.join(output, 'LICENSE.silero.txt'));
    await esbuild.build({ entryPoints: { 'speech-gate-worker': path.join(source, 'speech-gate-worker.ts'), 'audio-worklet': path.join(source, 'audio-worklet.ts') },
        outdir: output, bundle: true, platform: 'browser', format: 'esm', target: 'es2022', minify: true, sourcemap: false,
        conditions: ['browser'], mainFields: ['browser','module','main'], legalComments: 'eof' });
    await fs.rm(path.join(output, 'whisper-worker.js'), { force: true });
    await fs.rm(path.join(output, 'LICENSE.transformers.txt'), { force: true });
    const nativeOutput = await require('./build-native.cjs').buildNativeSpeech();
    await fs.cp(nativeOutput, path.resolve(frontend, '../backend/speech-runtime'), { recursive: true });
    const runtime = path.dirname(path.dirname(require.resolve('onnxruntime-web')));
    for (const file of await fs.readdir(path.join(runtime, 'dist'))) {
        if (/^ort-wasm-simd-threaded(?:\.jsep)?\.(?:mjs|wasm)$/.test(file)) await fs.copyFile(path.join(runtime, 'dist', file), path.join(output, 'wasm', file));
    }
    for (const [name, manifest] of [['onnxruntime', 'onnxruntime-web']]) {
        const root = path.dirname(path.dirname(require.resolve(manifest)));
        for (const file of ['LICENSE', 'LICENSE.txt']) { try { await fs.copyFile(path.join(root, file), path.join(output, `LICENSE.${name}.txt`)); break; } catch { /* Some distributions use the other license filename. */ } }
    }
    console.log('Built local Parakeet runtime and speech detector, audio capture worklet and WASM assets.');
}
module.exports = { buildSpeechAssets };
if (require.main === module) buildSpeechAssets(path.resolve(process.argv[2] || 'applications/browser/lib/frontend')).catch(error => { console.error(error); process.exitCode = 1; });
