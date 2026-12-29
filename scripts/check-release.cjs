const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {gunzipSync} = require('node:zlib');

// 只放行已审核的文件；扫描结果不打印匹配原文。图片变化必须重新人工看图。
const assets = new Map([
  ['panel-settings-1.4.jpg','b437bce5047b6efe33f7e121775cd5266776e1be7cc2102c081b08cfb0675612'],
  ['all-models-1.4.jpg','ec56f49ba8c466d2100d7ac6d228a1eefea4b03caa2a5de74be1e9af0b9f9bb7'],
  ['all-models-1.3.jpg','03b6c4c0962c495d5b59032b3ea1ed89d7348eb118fb176cc1e119ee0cf7ac7e'],
  ['panel-overview-1.3.jpg','2ac49956b3c50ec942ab5235dc4c06bda4538dd2c990401356b5ce6046e2ac1f'],
  ['settings-1.3.jpg','80dfc77f7f4295bc56e97e3bbc814444a89a0c4cd3aa7344d99f021ce933236e'],
  ['model-panel-overview.png','d199cded120f346e6be07974527c390bb91f51c10c30a7e85ab2905f445f7f6a'],
  ['quick-panel.png','fb93a82e6a0e0155b8aa42790b44bd24ab75185ef10d5037bcc23d8f6c309e2c'],
]);
const allowed = new Set([
  'package.json','LICENSE','README.md','SECURITY.md','build.cjs','index.js','client.js','icon.svg','cordis.patch.yml','locale/en.json','locale/zh.json',
  ...'effort-catalog.cjs expanded.cjs expanded.css five.cjs go-usage.cjs host-locales.json host-view.cjs logic.cjs panel.css quota.cjs relay-usage.cjs sidebar.cjs sidebar.css startup-defaults.cjs view-locales.json view.cjs'.split(' ').map(x=>'src/'+x),
  ...'audit channels-order depth-flow effort-catalog expanded five freshness go-usage integration interaction language logic model-effort publication quota relay-usage sidebar startup-defaults sticky'.split(' ').map(x=>'test/'+x+'.test.cjs'),
  ...Array.from(assets.keys(),x=>'docs/images/'+x),
]);
const repoOnly = new Set(['.gitignore','package-lock.json','scripts/check-release.cjs','.github/workflows/release.yml']);
const risks = [
  ['private key', /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/],
  ['access token', /(?:\b(?:sk-|gh[pousr]_|github_pat_|npm_|xox[baprs]-|AIza)[\w-]{12,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\beyJ[\w-]{8,}\.[\w-]+\.[\w-]+)/],
  ['credential URL', /[\w+.-]+:\/\/[^\s/"'`]+:[^\s/"'`]+@|[?&](?:token|access_token|api[_-]?key|password|signature)=[^\s&'"`]+/i],
  ['authorization', /\b(?:Bearer|Basic)\s+[\w+.~\/-]{8,}/i],
  ['literal credential', /(?:password|passwd|pwd|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|secret|token|authorization|cookie)["']?[ \t]*[:=][ \t]*(?!['"]Bearer ['"]\s*\+\s*key\b)(?:["'`][^"'`\r\n]+["'`]|[a-z0-9_+\/-]{8,}\s*$)/im],
  ['plain credential', /^\s*[\w.-]*(?:password|passwd|api[_-]?key|token|secret|pwd)\s*[:=]\s*[^\s'"`$\[{][^\s]*\s*$/im],
  ['local path', /[A-Z]:[\\/]+(?:Users|LEON)[\\/]|\/(?:Users|home)\/[^/\s]+\//i],
];
function audit(name, data, packed=false, preview=false) {
  if (!allowed.has(name) && (packed || !repoOnly.has(name))) throw Error('Unreviewed release path: '+name);
  if (name.startsWith('docs/images/')) {
    if (createHash('sha256').update(data).digest('hex') !== assets.get(path.basename(name))) throw Error('Review image: '+name);
    return;
  }
  const text = data.toString('utf8');
  if (text.includes('\0') || !Buffer.from(text).equals(data)) throw Error('Unexpected binary: '+name);
  if (!preview && !repoOnly.has(name) && /quick-model-panel-preview|quick-model-panel-test/.test(text)) throw Error('Preview identity: '+name);
  for (const [kind,pattern] of risks) {
    const hit = pattern.exec(text);
    if (hit) throw Error(`${name}:${text.slice(0,hit.index).split('\n').length} — ${kind}`);
  }
}
function auditSource(root,preview) {
  let count=0;
  function walk(dir) {
    for(const d of fs.readdirSync(path.join(root,dir),{withFileTypes:true})) {
      const name=dir+d.name;
      if(!dir && ['.git','node_modules','dist'].includes(name)) continue;
      if(d.isDirectory()) walk(name+'/');
      else {
        if(!d.isFile()) throw Error('Link or special file: '+name);
        audit(name,fs.readFileSync(path.join(root,name)),false,preview); count++;
      }
    }
  }
  walk('');console.log('Source files checked:',count);
  if(fs.existsSync(path.join(root,'.git'))) {
    const git = args=>execFileSync('git',args,{cwd:root,stdio:['ignore','pipe','ignore']});
    const entries = git(['ls-files','--stage','-z']).toString().split('\0').filter(Boolean);
    for(const entry of entries) {
      const match=/^100(?:644|755) ([a-f0-9]+) 0\t(.+)$/.exec(entry);
      if(!match) throw Error('Unresolved or non-regular Git entry');
      audit(match[2],git(['cat-file','blob',match[1]]));
    }
    console.log('Git index files checked:',entries.length);
  }
}
// 当前白名单全是短路径普通文件，任何其他 tar 类型均须另行审核。
function auditArchive(bytes,paths) {
  const tar=gunzipSync(bytes),left=new Set(paths);
  for(let pos=0;pos<tar.length && tar[pos];) {
    const header=tar.subarray(pos,pos+512);
    const name=header.toString('utf8',0,100).split('\0')[0];
    const size=parseInt(header.toString('ascii',124,136),8);
    if(!name.startsWith('package/') || !left.delete(name.slice(8)) || ![0,48].includes(header[156]) || header[345] || !Number.isSafeInteger(size) || size<0 || pos+512+size>tar.length) throw Error('Unexpected tar entry');
    audit(name.slice(8),tar.subarray(pos+512,pos+512+size),true);
    pos+=512+Math.ceil(size/512)*512;
  }
  if(left.size || !paths.length) throw Error('Incomplete archive');
}
if (require.main !== module) { module.exports={audit,auditArchive}; return; }
const [source, version, output] = process.argv.slice(2);
if (!source || !version) throw Error('Usage: node check-release.cjs SOURCE VERSION [OUTPUT_DIR]');
if (version==='--audit-only') { auditSource(source,path.basename(path.resolve(source))==='quick-model-panel-test'); return; }
auditSource(source,false);
const pkg = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
if (pkg.private || pkg.name !== '@leonchan2840/dsh-quick-model-panel' || pkg.repository?.url !== 'git+https://github.com/leonchan2840/dsh-quick-model-panel.git') throw Error('Wrong repository or non-release package');
if (!/^\d+\.\d+\.\d+$/.test(version) || version !== pkg.version) throw Error('Version mismatch or preview');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-check-'));
function npm(args, capture = false) {
  const win = process.platform === 'win32';
  return execFileSync(win ? 'cmd.exe' : 'npm', win ? ['/d','/c','npm.cmd', ...args] : args,
    {cwd: tmp, encoding: 'utf8', stdio: capture ? ['ignore','pipe','inherit'] : 'inherit'});
}
try {
  const files = ['package.json','LICENSE','README.md','SECURITY.md','build.cjs','index.js','client.js','icon.svg','cordis.patch.yml','locale','src','test','docs'];
  const locked = fs.existsSync(path.join(source,'package-lock.json'));
  if (locked) files.push('package-lock.json');
  for (const file of files) fs.cpSync(path.join(source,file), path.join(tmp,file), {recursive:true});
  npm([...(locked ? ['ci'] : ['install','--no-package-lock']), '--ignore-scripts','--no-audit','--no-fund']);
  npm(['run','build']);
  audit('client.js',fs.readFileSync(path.join(tmp,'client.js')));
  npm(['test']);
  const [report] = JSON.parse(npm(['pack','--json','--ignore-scripts'], true));
  const paths = report.files.map(f => f.path);
  if (report.name !== pkg.name || report.version !== version || paths.some(p => /(^|\/)(\.|node_modules\/|quick-model-panel-test|memory\.md|.*\.(pem|key|zip|tgz)$)/i.test(p))) throw Error('Unexpected package contents');
  for (const file of ['index.js','client.js','package.json','cordis.patch.yml']) if (!paths.includes(file)) throw Error('Missing ' + file);
  const file = path.join(tmp, report.filename);
  auditArchive(fs.readFileSync(file),paths);
  console.log(paths.sort().join('\n'));
  console.log(report.filename, paths.length, 'SHA256', createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
  if (output) fs.copyFileSync(file, path.join(output,report.filename), fs.constants.COPYFILE_EXCL);
} finally {
  fs.rmSync(tmp, {recursive:true, force:true});
}
