// From the website root: node _migration/byjqt.mjs [new-output-directory]
// Default is an offline check only. Never deploy or alter the Pages source.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const git = (...args) => execFileSync('git', args, {maxBuffer: 32*1024*1024});
const revision = git('rev-parse','HEAD').toString().trim();
const read = file => git('show', revision + ':' + file);
const original = 'https://jqtenterprises.com';
const target = 'https://byjqt.com';
assert.equal(read('CNAME').toString().trim(), 'jqtenterprises.com');
const pages = ['','privacy/','kept/', ...['faq','how','pricing','privacy','record','rowan',
  'security','terms','walkthrough'].map(slug => 'kept/' + slug + '/')];
const assets = ['logo.png','script.js','lead.js','styles.css','kept/kept.css','kept/legal.css',
  'assets/og-jqt.jpg','assets/og-kept.jpg', ...['jqt-city','kept-hospitality'].flatMap(name =>
    ['.jpg','-1280.mp4','-1920.mp4'].map(ext => 'assets/' + name + '-hero' + ext))];
const files = new Map();
for (const file of assets) {
  const bytes = read(file);
  assert(bytes.length && bytes.length <= 25*1024*1024, file);
  files.set('public/' + file, bytes);
}
const forms = [];
for (const file of [...pages.map(p => p+'index.html'), 'robots.txt','sitemap.xml']) {
  const src = read(file).toString();
  let expected = src;
  if (file === 'privacy/index.html') {
    expected = src.replace('What jqtenterprises.com collects', 'What byjqt.com collects')
      .replace('It goes to our inbox and to Attio, our CRM.', 'It goes to our inbox.');
  }
  if (file === 'kept/privacy/index.html') {
    expected = src.replace('<p>jqtenterprises.com, including its forms', '<p>byjqt.com, including its forms')
      .replace('>jqtenterprises.com/privacy</a>', '>byjqt.com/privacy</a>')
      .replace(/^ *<tr><td>Attio<\/td>.*<\/tr>\n/m, '');
  }
  const out = expected.replaceAll(original+'/',target+'/');
  assert.equal(out.replaceAll(target+'/',original+'/'),expected);
  if (file.endsWith('.html')) {
    assert(src.includes('</head>'),file);
    assert.equal(out.slice(out.indexOf('</head>')),expected.slice(expected.indexOf('</head>')),file);
    forms.push(...Array.from(out.matchAll(/data-lead="([^"]+)"/g), m => m[1]));
    for (const [,link] of out.matchAll(/(?:href|src|poster)="([^"]+)"/g)) {
      const url = new URL(link, target+'/'+file);
      if (url.origin !== target) continue;
      const path = url.pathname.slice(1);
      assert(pages.includes(path) || assets.includes(path) || path.endsWith('index.html') && pages.includes(path.slice(0,-10)),file+' -> '+link);
    }
  }
  files.set('public/' + file,out);
}
assert.deepEqual(forms.sort(),['jqt_project','kept_demo','kept_walkthrough']);
assert(files.get('public/kept/rowan/index.html').includes('https://demo.kept.jqtenterprises.com/demo/'));
assert(files.get('public/lead.js').toString().includes("fetch('/api/lead'"));
const lead = read('worker/src/index.js').toString();
const config = read('worker/wrangler.toml').toString();
const bindings = config.slice(config.indexOf('[vars]')).replace(original,target);
assert(bindings.startsWith('[vars]') && bindings.includes('SITE_ORIGIN = "'+target+'"'));
assert(!bindings.includes('routes ='));
const date = config.match(/^compatibility_date = "[^"]+"$/m)[0];
files.set('lead.js',lead);
files.set('wrangler.toml',[
  'name = "byjqt-web"', 'main = "lead.js"', date,
  'workers_dev = false','preview_urls = false','routes = []',
  '[assets]','directory = "./public"','run_worker_first = ["/api/*"]',
  bindings
].join('\n'));

// Run the real handler and MIME builder. Replace only platform bindings and time.
for (const [path, value] of files) {
  if (typeof value === 'string' || path.endsWith('.js')) {
    assert.doesNotMatch(value.toString(), /\battio\b|attio_token|\bcrm\b/i, path);
  }
}
const stub = lead.replace("import { EmailMessage } from 'cloudflare:email';", `
  export const events = [], timers = new Map();
  const console = { error: (...args) => events.push(args) };
  const setTimeout = (fn, ms) => { timers.set(fn, ms); return fn; };
  const clearTimeout = fn => timers.delete(fn);
  class EmailMessage {
    constructor(from, to, raw) { Object.assign(this, {from, to, raw}); }
  }
`);
const {default: worker, events, timers} = await import('data:text/javascript;base64,'+Buffer.from(stub).toString('base64'));
let count = 0;
async function test(type, mode, expected, origin=target, overrides={}) {
  const payload = {type,elapsed:5000,name:'Test User',company:'Test Hotel',
    email:'test@example.invalid',role:'Owner',rooms:'Under 50',message:'Testing',...overrides};
  const request = new Request(target+'/api/lead',{method:'POST',
    headers:{origin,'content-type':'application/json'},body:JSON.stringify(payload)});
  events.length = 0;
  const calls = [];
  let finish;
  const env = {
    SITE_ORIGIN:target, FROM_ADDR:'from@example.invalid', NOTIFY_TO:'to@example.invalid',
    LIMITER:{limit:async()=>({success:mode!=='limited'})},
    NOTIFY:{async send(message) {
      calls.push(message);
      if (mode==='failed') throw Error(payload.email);
      if (mode==='stall') return new Promise(resolve => { finish = resolve; });
    }}
  };
  const result = worker.fetch(request,env);
  if (mode==='stall') {
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual([...timers.values()],[8000]);
    for (const fire of timers.keys()) fire();
  }
  const response = await result;
  assert.equal(response.status,expected);
  assert.equal((await response.json()).ok,expected===200);
  assert.equal(timers.size,0);
  assert.equal(calls.length,[200,503].includes(expected)?1:0);
  if (calls.length) {
    assert.equal(calls[0].to,env.NOTIFY_TO);
    assert(calls[0].raw.includes('Reply-To: '+payload.email));
    const body = Buffer.from(calls[0].raw.split('\r\n\r\n')[1],'base64').toString();
    assert(body.includes(payload.company) && body.includes(payload.message));
    assert.doesNotMatch(body,/attio|\bcrm\b/i);
  }
  if (mode==='stall') finish();
  assert.deepEqual(events, expected===503 ?
    [[mode==='stall'?'lead_delivery_timeout':'lead_delivery_failed']] : []);
  count++;
}
for (const type of forms) {
  await test(type,'accepted',200);
  await test(type,'failed',503);
  await test(type,'accepted',200);
  await test(type,'stall',503);
  await test(type,'accepted',200);
  for (const elapsed of [0, 1999, undefined, null, '2000']) {
    await test(type,'filtered',400,target,{elapsed});
  }
  await test(type,'filtered',400,target,{website:'filled'});
  await test(type,'accepted',200,target,{elapsed:2000});
  await test(type,'limited',429);
  await test(type,'wrong',403,original);
  await test(type,'wrong',403,'https://byjqt.com.example.invalid');
}
console.log(pages.length+' pages, '+assets.length+' assets, '+count+' form checks passed');
const output = process.argv[2];
if (output) {
  mkdirSync(output,{recursive:false});
  for (const [path,data] of files) {
    const dest = join(output,path);
    mkdirSync(dirname(dest),{recursive:true});
    writeFileSync(dest,data,{flag:'wx'});
  }
}
