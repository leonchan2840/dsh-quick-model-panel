'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const pkg = JSON.parse(read('package.json'));

test('public package, patch and generated client use the same owned npm name', () => {
  assert.equal(pkg.name, '@leonchan2840/dsh-quick-model-panel');
  assert.equal(pkg.private, undefined);
  const names = [...read('cordis.patch.yml').matchAll(/name:\s*'([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(names, [pkg.name]);
  let descriptor;
  vm.runInNewContext(read('client.js'), { window: { __ModuleLoader__: { load: value => { descriptor = value; } } } });
  assert.equal(descriptor.id, pkg.name);
  // 只核对模块描述符，不伪造宿主 React 或执行实际 UI。
  assert.equal(typeof descriptor.factory, 'function');
});

test('build reads the manifest name instead of baking a local package scope into the loader', () => {
  const renamed = '@example/dsh-quick-model-panel';
  const virtualFs = { readFileSync(file, encoding) {
    if (path.resolve(file) === path.join(root, 'package.json')) return JSON.stringify({ ...pkg, name: renamed });
    return fs.readFileSync(file, encoding);
  } };
  const loaded = { exports: {} };
  const requireModule = name => {
    if (name === 'node:fs') return virtualFs;
    if (name === 'node:path') return path;
    throw new Error('Unexpected build dependency: ' + name);
  };
  vm.runInNewContext(read('build.cjs'), { require: requireModule, module: loaded, __dirname: root });
  const result = loaded.exports.buildClient();
  assert.ok(result.includes('id: ' + JSON.stringify(renamed)));
  assert.ok(!result.includes('@local/dsh-quick-model-panel'));
});

test('README links the market and documents the published npm release', () => {
  const readme = read('README.md');
  assert.ok(readme.includes(`refs/tags/v${pkg.version}.zip`));
  assert.ok(readme.includes('https://dshopen.org/index.json'));
  assert.ok(readme.includes(`dsh plugin --profile desktop add ${pkg.name}@${pkg.version}`));
  assert.ok(readme.includes(`更新到 ${pkg.version}`));
  assert.ok(!readme.includes('本次 GitHub 发行没有更新 npm'));
  assert.ok(!readme.includes('当前公开版本 1.2.1'));
});

test('release includes real screenshot resources and no installation lifecycle scripts', () => {
  assert.equal(pkg.publishConfig.access, 'public');
  assert.equal(pkg.publishConfig.registry, 'https://registry.npmjs.org/');
  for (const name of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(pkg.scripts[name], undefined);
  assert.deepEqual(pkg.dependencies, { '@deepseek-ai/schemastery': '3.19.0' });
  // 固定已审核的公开副本，防止误换成含账户金额的原始截图。
  const screenshotHashes = {
    'panel-settings-1.4.jpg': 'b437bce5047b6efe33f7e121775cd5266776e1be7cc2102c081b08cfb0675612',
    'all-models-1.4.jpg': 'ec56f49ba8c466d2100d7ac6d228a1eefea4b03caa2a5de74be1e9af0b9f9bb7',
    'panel-overview-1.3.jpg': '2ac49956b3c50ec942ab5235dc4c06bda4538dd2c990401356b5ce6046e2ac1f',
    'settings-1.3.jpg': '80dfc77f7f4295bc56e97e3bbc814444a89a0c4cd3aa7344d99f021ce933236e',
    'all-models-1.3.jpg': '03b6c4c0962c495d5b59032b3ea1ed89d7348eb118fb176cc1e119ee0cf7ac7e',
  };
  for (const [file, expectedHash] of Object.entries(screenshotHashes)) {
    const relative = 'docs/images/' + file;
    const bytes = fs.readFileSync(path.join(root, relative));
    assert.equal(bytes.subarray(0, 3).toString('hex'), 'ffd8ff');
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), expectedHash);
    assert.ok(read('README.md').includes('./' + relative));
  }
  for (const name of ['README.md', 'SECURITY.md']) assert.ok(!read(name).includes('保留 `private: true`'));
});

test('official namespace and all quota and effort routes agree across Host and Client',()=>{
  assert.ok(read('cordis.patch.yml').includes('id: quick-model-panel\n') || read('cordis.patch.yml').includes('id: quick-model-panel\r\n'));
  assert.ok(read('src/host-view.cjs').includes("const NS = 'quick-model-panel';"));
  for(const [file,name] of [['go-usage','go-usage'],['relay-usage','relay-usage'],['effort-catalog','efforts']]){
    const route='/api/quick-model-panel/'+name;
    assert.ok(read('src/'+file+'.cjs').includes(route));
    assert.ok(read('client.js').includes(route));
  }
});
