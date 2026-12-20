import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';

const desktop=fs.realpathSync(fileURLToPath(new URL('../../',import.meta.url)));
export const appServerArgs=['app-server','--stdio','-c','features.plugins=false'];
export function fixtureRoot() {
  const root=fs.realpathSync(process.env.USAGE_FIXTURE_ROOT);
  assert.equal(path.dirname(root),desktop);
  assert.match(path.basename(root),/^\.quota-lifecycle-/);
  return root;
}
export function record(root,kind,data) {
  fs.appendFileSync(path.join(root,'events.jsonl'),JSON.stringify({kind,pid:process.pid,data})+'\n');
}

if(process.argv[1]===fileURLToPath(import.meta.url)) {
  const root=fixtureRoot(), mode=process.env.USAGE_FIXTURE_MODE;
  assert.deepEqual(process.argv.slice(2),appServerArgs);
  assert.equal(process.env.CODEX_HOME,path.join(root,'codex-home'));
  record(root,'spawn');
  const hold=setTimeout(()=>process.exit(91),7000);
  const lines=readline.createInterface({input:process.stdin});
  const methods=['initialize','initialized','account/read','account/rateLimits/read'];
  const reply=(id,result,error)=>process.stdout.write(JSON.stringify({id,result,error})+'\n');
  const limits={accountId:'fixture-workspace',rateLimits:{planType:'pro',primary:{windowDurationMins:300,usedPercent:19}}};
  let calls=0,release;
  lines.on('line',line=>{
    const request=JSON.parse(line);
    assert.equal(request.method,methods[calls++]);
    record(root,request.method,request.params);
    if(request.id===1)reply(1,{});
    if(request.id===2){
      assert.strictEqual(request.params.refreshToken,false);
      if(mode==='fallback')reply(2,undefined,{code:-32603,message:'workspace routing discovery timed out'});
      else reply(2,{account:{type:mode==='api-key'?'apiKey':'chatgpt',email:'fixture@example.test',planType:'plus'}});
    }
    if(request.id===3 && mode==='handoff'){
      release=setInterval(()=>{
        if(fs.existsSync(path.join(root,'release.flag'))){clearInterval(release);reply(3,limits);}
      },20);
    } else if(request.id===3 && mode!=='hold')reply(3,limits);
  });
  process.stdin.once('end',()=>{
    record(root,'eof');
    clearInterval(release);
    // The marker after asynchronous teardown distinguishes EOF grace from a
    // worker that merely initiates cleanup and exits before the child.
    setTimeout(()=>{record(root,'teardown');clearTimeout(hold);},45);
  });
}
