import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {fileURLToPath} from 'node:url';
import {setTimeout as pause} from 'node:timers/promises';
import {accountFingerprint,atomicJson,readUsage,stopUsageQueries} from '../runtime/usage.mjs';
import {appServerArgs} from './fixtures/usage-lifecycle-node.mjs';

const desktop=fs.realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const cliFixture=fileURLToPath(new URL('./fixtures/usage-lifecycle-node.mjs',import.meta.url));
const guard=new URL('./fixtures/usage-lifecycle-guard.mjs',import.meta.url).href;
const watch=fileURLToPath(new URL('../runtime/watch.mjs',import.meta.url));
const read=file=>{try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return null;}};
const configText='[features]\nplugins = true\n';

function fixture(t,mode='ok') {
  const root=fs.mkdtempSync(path.join(desktop,'.quota-lifecycle-'));
  const codexHome=path.join(root,'codex-home'), codexConfig=path.join(codexHome,'config.toml');
  fs.mkdirSync(codexHome);fs.writeFileSync(codexConfig,configText);
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^SystemRoot$/i.test(key)));
  Object.assign(env,{USAGE_FIXTURE_ROOT:root,USAGE_FIXTURE_MODE:mode,CODEX_HOME:codexHome,USERPROFILE:root,HOME:root,DSH_HOME:root,LOCALAPPDATA:root,PATH:''});
  const children=[];
  t.after(async()=>{
    for(const child of children.reverse()){
      if(!child.result())child.proc.kill();
      await child.ended;
    }
    assert.equal(path.dirname(fs.realpathSync(root)),desktop);
    assert.match(path.basename(root),/^\.quota-lifecycle-/);
    assert.equal(fs.readFileSync(codexConfig,'utf8'),configText);
    fs.rmSync(root,{recursive:true});
  });
  function launch(args,stdio=['pipe','pipe','pipe']) {
    const proc=spawn(process.execPath,args,{cwd:root,env,windowsHide:true,stdio});
    let result,diagnostic='';
    proc.stdin?.on('error',()=>{});
    proc.stderr?.on('data',bytes=>{diagnostic+=bytes;});
    const ended=new Promise(resolve=>{
      proc.once('error',error=>resolve(result={error}));
      proc.once('close',(code,signal)=>resolve(result={code,signal}));
    });
    const child={proc,ended,result:()=>result,log:()=>diagnostic};
    children.push(child);return child;
  }
  function events() {
    let log;try{log=fs.readFileSync(path.join(root,'events.jsonl'),'utf8');}catch(error){if(error.code==='ENOENT')return [];throw error;}
    return log.split('\n').slice(0,-1).map(JSON.parse);
  }
  return {root,launch,events};
}

async function waitFor(check,description,diagnostics=()=>'',timeout=4500) {
  const deadline=Date.now()+timeout;
  while(Date.now()<deadline){const result=check();if(result)return result;await pause(20);}
  assert.fail(description+'\n'+diagnostics());
}

function readFixture(t,mode,options={}) {
  const f=fixture(t,mode);let child;
  const result=readUsage(process.execPath,{timeoutMs:3000,shutdownGraceMs:500,...options,spawnProcess(exe,args,spawnOptions){
    assert.equal(exe,process.execPath);
    assert.deepEqual(args,appServerArgs);
    assert.deepEqual(spawnOptions,{windowsHide:true,stdio:['pipe','pipe','pipe']});
    child=f.launch([cliFixture,...args]);return child.proc;
  }});
  return {result,events:f.events,child:()=>child};
}

test('native query only reads quota, applies a child-local override, and waits for normal EOF exit',{timeout:8000},async t=>{
  const keys=[],f=readFixture(t,'ok',{onAccount:key=>keys.push(key)});
  const snapshot=await f.result;
  assert.deepEqual(f.child().result(),{code:0,signal:null});
  assert.equal(snapshot.source,'official');
  assert.equal(snapshot.plan,'pro');
  assert.equal(snapshot.windows[0].remaining,81);
  assert.equal(snapshot.accountKey,accountFingerprint({type:'chatgpt',email:'fixture@example.test'}));
  assert.deepEqual(keys,[snapshot.accountKey]);
  assert.doesNotMatch(JSON.stringify(snapshot),/fixture@example/);
  const events=f.events();
  assert.deepEqual(events.map(e=>e.kind),['spawn','initialize','initialized','account/read','account/rateLimits/read','eof','teardown']);
  assert.deepEqual(events[1].data.clientInfo.name,'dsh_gpt_companion');
});

test('routing fallback and unsupported auth retain distinct identity and error semantics',{timeout:8000},async t=>{
  const keys=[], fallback=readFixture(t,'fallback',{onAccount:key=>keys.push(key)});
  const snapshot=await fallback.result;
  assert.deepEqual(keys,[null]);
  assert.equal(snapshot.ok,true);
  assert.equal(snapshot.accountKey,null);
  assert.equal(snapshot.accountVerified,false);
  assert.equal(snapshot.clearPrevious,true);
  assert.doesNotMatch(JSON.stringify(snapshot),/fixture-workspace/);
  const api=readFixture(t,'api-key');
  assert.equal((await api.result).errorCode,'AUTH_MODE_UNSUPPORTED');
  assert.equal(api.events().some(e=>e.kind==='account/rateLimits/read'),false);
});

test('a fake child that never closes is released with a bounded cleanup failure',{timeout:2500},async()=>{
  const before=process.listenerCount('exit'), order=[];
  const proc=new EventEmitter();
  proc.stdin=new PassThrough();proc.stdout=new PassThrough();proc.stderr=new PassThrough();
  proc.stdin.on('finish',()=>order.push('EOF'));
  proc.kill=signal=>{order.push(signal);return false;};
  proc.unref=()=>order.push('unref');
  const result=readUsage('never-launch',{shutdownGraceMs:20,spawnProcess:()=>proc});
  await stopUsageQueries();
  assert.equal((await result).errorCode,'APP_SERVER_CLEANUP_TIMEOUT');
  assert.deepEqual(order,['EOF','SIGTERM','SIGKILL','unref']);
  assert.ok([proc.stdin,proc.stdout,proc.stderr].every(stream=>stream.destroyed));
  assert.equal(process.listenerCount('exit'),before);
});

// The macOS kernel lock spawns /usr/bin/lockf. This guarded fixture permits
// only its own Node CLI and the Windows/Linux per-data-directory endpoint.
const watchTest={skip:process.platform==='darwin',timeout:10000};
function watcher(t,{mode='hold',ownedStdin=true,externalParent=false,hostSource='codex'}={}) {
  const f=fixture(t,mode), dataDir=path.join(f.root,'state'), bridgeRoot=path.join(f.root,'bridge');
  const config=path.join(f.root,'installation.json'), status=path.join(dataDir,'status.json');
  const parent=externalParent?f.launch(['-e','setInterval(()=>{},1000)'],'ignore'):null;
  const quota=remaining=>atomicJson(path.join(bridgeRoot,'quota.json'),{ok:true,queryOk:true,source:'dsh',clearPrevious:true,windows:[{remaining}]});
  quota(91);
  const options={dataDir,bridgeRoot,codexPath:process.execPath,hostSource:hostSource==='default'?undefined:hostSource};
  fs.writeFileSync(config,JSON.stringify(options));
  const child=f.launch(['--import',guard,watch,config,String(parent?.proc.pid??process.pid),'--inherit-stop',...(ownedStdin?['--owned-stdin']:[])],['pipe','ignore','pipe']);
  const seen=kind=>f.events().some(e=>e.kind===kind);
  const diagnostic=()=>child.log()+'\n'+JSON.stringify(f.events());
  const ready=()=>waitFor(()=>seen('account/rateLimits/read'),'fixture did not reach an active native quota read',diagnostic);
  async function stopped() {
    const result=await waitFor(child.result,'worker did not stop',diagnostic);
    assert.deepEqual(result,{code:0,signal:null},diagnostic());
    assert.equal(seen('blocked'),false,diagnostic());
    assert.equal(fs.existsSync(path.join(dataDir,'worker.lock')),false);
    assert.equal(fs.existsSync(path.join(dataDir,'worker-status.json')),false);
    return result;
  }
  return {...f,dataDir,status,child,parent,quota,seen,diagnostic,ready,stopped};
}

for(const action of ['owned stdin EOF','stop.flag','parent PID exit'])test(`watch waits for an in-flight native query on ${action}`,watchTest,async t=>{
  const f=watcher(t,{ownedStdin:action!=='parent PID exit',externalParent:action==='parent PID exit'});
  await f.ready();
  if(action==='owned stdin EOF')f.child.proc.stdin.end();
  else if(action==='stop.flag')fs.writeFileSync(path.join(f.dataDir,'stop.flag'),'stop-fixture');
  else {f.parent.proc.kill();await f.parent.ended;}
  await f.stopped();
  assert.deepEqual(f.events().map(e=>e.kind),['spawn','initialize','initialized','account/read','account/rateLimits/read','eof','teardown']);
  assert.equal(read(f.status)?.error,'正在读取当前账户额度…','do not publish cancelled native quota');
  if(action==='stop.flag')assert.equal(fs.readFileSync(path.join(f.dataDir,'stop.flag'),'utf8'),'stop-fixture');
});

test('private handoff finishes one native query and does not start queued work',watchTest,async t=>{
  const f=watcher(t,{mode:'handoff'});
  await f.ready();
  const owner=read(path.join(f.dataDir,'worker.lock'));
  const handoff=path.join(f.dataDir,`worker-handoff-${owner.token}.flag`);
  fs.writeFileSync(handoff,'handoff-fixture');
  fs.writeFileSync(path.join(f.dataDir,'refresh.flag'),'leave-for-next-owner');
  await pause(1150);
  assert.equal(f.child.result(),undefined,'handoff must not cancel the running query');
  assert.equal(f.seen('eof'),false);
  fs.writeFileSync(path.join(f.root,'release.flag'),'release');
  await f.stopped();
  assert.equal(f.seen('teardown'),true);
  assert.equal(read(f.status)?.windows[0]?.remaining,81);
  assert.equal(f.events().filter(e=>e.kind==='spawn').length,1);
  assert.equal(fs.existsSync(handoff),false);
});

test('missing source defaults to periodic DSH snapshot reads, never starting Codex',watchTest,async t=>{
  const f=watcher(t,{hostSource:'default'});
  await waitFor(()=>read(f.status)?.windows[0]?.remaining===91,'initial fake bridge snapshot not published',f.diagnostic);
  f.quota(73);
  await waitFor(()=>read(f.status)?.windows[0]?.remaining===73,'fake bridge snapshot not refreshed',f.diagnostic);
  f.child.proc.stdin.end();
  await f.stopped();
  assert.equal(read(f.status).source,'dsh');
  assert.ok(f.events().length>=2);
  assert.ok(f.events().every(e=>e.kind==='bridge'),f.diagnostic());
});
