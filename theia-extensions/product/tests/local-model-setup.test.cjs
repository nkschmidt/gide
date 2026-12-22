require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { LocalModelService } = require('../lib/node/local-model-service');

test('startup and project creation share setup; failed setup can be retried without duplicate downloads', async () => {
    const service = new LocalModelService();
    let attempts = 0;
    let finish;
    service.installAndPull = async () => {
        attempts++;
        await new Promise(resolve => { finish = resolve; });
        if (attempts === 1) throw new Error('Temporary connection failure');
        service.job = { state: 'done', phase: 'Ready', completed: 1, total: 1 };
    };
    service.onStart();
    service.ensureSetup();
    assert.equal(attempts, 1);
    finish();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(service.job.state, 'error');
    service.ensureSetup();
    service.ensureSetup();
    assert.equal(attempts, 2);
    finish();
    await new Promise(resolve => setImmediate(resolve));
    service.ensureSetup();
    assert.equal(service.job.state, 'done');
    assert.equal(attempts, 2);
});
