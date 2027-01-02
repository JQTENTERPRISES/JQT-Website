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
    expected = src.replace('What jqtenterprises.com collects', 'What byjqt.com collects');
  }
  if (file === 'kept/privacy/index.html') {
    expected = src.replace('<p>jqtenterprises.com, including its forms', '<p>byjqt.com, including its forms')
      .replace('>jqtenterprises.com/privacy</a>', '>byjqt.com/privacy</a>');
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
  '[secrets]','required = ["ATTIO_TOKEN"]',bindings
].join('\n'));

// Run the real request and delivery logic offline. Substitute both external services.
const prefix = lead.split('async function toAttio(')[0];
assert(prefix.length < lead.length);
const stub = prefix.replace("import { EmailMessage } from 'cloudflare:email';",'')
  + `
const console = {error: (...args) => events.push(args)};
export const events = [];
async function toAttio(data,env) {
  env.calls.push(data.type);
  if (!env.crm) throw Error(data.email);
  return {ok:true};
}
async function notify(data,crm,env) {
  env.calls.push('email');
  if (!env.mail) throw Error(data.email);
}`;
const {default: worker, events} = await import('data:text/javascript;base64,'+Buffer.from(stub).toString('base64'));
const test = async (origin,type,expected,limited=false,crm=true,mail=true) => {
  const payload = {type,elapsed:5000,name:'Test User',company:'Test Hotel',
    email:'test@example.invalid',role:'Owner',rooms:'Under 50',message:'Testing'};
  const request = new Request(target+'/api/lead',{method:'POST',
    headers:{origin,'content-type':'application/json'},body:JSON.stringify(payload)});
  const pending = [], calls = [];
  events.length = 0;
  const response = await worker.fetch(request,{SITE_ORIGIN:target,crm,mail,calls,
    LIMITER:{limit:async()=>({success:!limited})}},{waitUntil:p=>pending.push(p)});
  assert.equal(response.status,expected);
  await Promise.all(pending);
  assert.equal((await response.json()).ok,expected===200);
  assert.deepEqual(calls,[200,503].includes(expected)?[type,'email']:[]);
  const errors = [];
  if (!crm) errors.push(['lead_attio_failed']);
  if (!mail) errors.push([crm?'lead_notification_failed':'lead_delivery_failed']);
  assert.deepEqual(events,errors);
};
for (const type of forms) {
  await test(target,type,200);
  await test(target,type,200,false,true,false);
  await test(target,type,200,false,false,true);
  await test(target,type,503,false,false,false);
  await test(original,type,403);
  await test('https://byjqt.com.example.invalid',type,403);
  await test(target,type,429,true);
}
console.log(pages.length+' original pages, '+assets.length+' unchanged assets, 21 form checks passed');
const output = process.argv[2];
if (output) {
  mkdirSync(output,{recursive:false});
  for (const [path,data] of files) {
    const dest = join(output,path);
    mkdirSync(dirname(dest),{recursive:true});
    writeFileSync(dest,data,{flag:'wx'});
  }
}
