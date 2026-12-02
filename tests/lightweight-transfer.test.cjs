const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');
const { createHash } = require('node:crypto');
const { transferFiles } = require('../electron/lightweight-transfer.cjs');

const fileUrl = (name) => `https://example.invalid/trunk/${name}@7`;
function fakeCommand(files, batchOutput) {
  return async (_exe, args, options) => {
    if (args[0] === 'proplist') return '<properties></properties>';
    assert.equal(args[0], 'cat');
    const names = args.slice(3).map((url) => url.split('/').at(-1).replace(/@7$/, ''));
    let data = Buffer.concat(names.map((name) => files.get(name)));
    if (names.length > 1 && batchOutput) data = batchOutput(data);
    const result = await options.consume(Readable.from([data]));
    return result;
  };
}

for (const failure of ['short', 'long', 'exit']) {
  test(`batch ${failure} failure falls back without publishing incorrectly split files`, { timeout: 10000 }, async () => {
    const root = await fs.mkdtemp(path.join(__dirname, '.tmp-transfer-'));
    try {
      const files = new Map([['a', Buffer.from('first')], ['b', Buffer.from('second')], ['empty', Buffer.alloc(0)]]);
      const entries = [...files].map(([name, bytes]) => [name, { size: bytes.length, revision: 7 }]);
      const original = fakeCommand(files, failure === 'short' ? (data) => data.subarray(1) : failure === 'long' ? (data) => Buffer.concat([data, Buffer.from('extra')]) : undefined);
      const command = async (exe, args, options) => {
        const result = await original(exe, args, options);
        if (failure === 'exit' && args[0] === 'cat' && args.length > 4) throw new Error('svn exited with code 1');
        return result;
      };
      const completed = [];
      let bytes = 0;
      await transferFiles({ entries, revision: 7, fileUrl, command, svnPath: 'fake', downloadsDir: root,
        onBytes: (count) => { bytes += count; },
        onFile: async ([name], temporary, result) => {
          completed.push(name);
          assert.deepEqual(await fs.readFile(temporary), files.get(name));
          assert.equal(result.hash, createHash('sha1').update(files.get(name)).digest('hex'));
        }
      });
      assert.equal(completed.length, files.size);
      assert.equal(new Set(completed).size, files.size);
      assert.equal(bytes, 11);
      assert.deepEqual(await fs.readdir(root), []);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
}

test('large and medium files stream within a low buffer budget', { timeout: 20000 }, async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-transfer-stream-'));
  try {
    const entries = [['medium', { size: 40 * 1024 ** 2 }], ['large', { size: 70 * 1024 ** 2 }]];
    const chunk = Buffer.alloc(1024 ** 2, 0xa5);
    const completed = [];
    const command = async (_exe, args, options) => {
      if (args[0] === 'proplist') return '<properties/>';
      const name = args[3].split('/').at(-1).replace(/@7$/, '');
      const size = entries.find(([key]) => key === name)[1].size;
      return options.consume(Readable.from((async function* () { for (let i = 0; i < size / chunk.length; i++) yield chunk; })()));
    };
    await transferFiles({ entries, revision: 7, fileUrl, command, svnPath: 'fake', downloadsDir: root, memoryLimitMiB: 64,
      onFile: async ([name, file], temporary, result) => {
        assert.equal((await fs.stat(temporary)).size, file.size);
        const hash = createHash('sha1');
        for (let i = 0; i < file.size / chunk.length; i++) hash.update(chunk);
        assert.equal(result.hash, hash.digest('hex'));
        completed.push(name);
      }
    });
    assert.equal(completed.length, 2);
    assert.deepEqual(await fs.readdir(root), []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('cancellation releases memory waiters and removes staged files', { timeout: 10000 }, async () => {
  const root = await fs.mkdtemp(path.join(__dirname, '.tmp-transfer-cancel-'));
  try {
    const files = new Map(Array.from({ length: 96 }, (_, index) => [`file-${index}`, Buffer.alloc(1024 ** 2, index)]));
    const entries = [...files].map(([name, data]) => [name, { size: data.length }]);
    const controller = new AbortController();
    await assert.rejects(transferFiles({ entries, revision: 7, fileUrl, command: fakeCommand(files), svnPath: 'fake', downloadsDir: root,
      memoryLimitMiB: 64, signal: controller.signal,
      onFile: async () => { controller.abort(); controller.signal.throwIfAborted(); }
    }), { name: 'AbortError' });
    assert.deepEqual(await fs.readdir(root), []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
