import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import children from 'node:child_process';
import net from 'node:net';
import {createHash} from 'node:crypto';
import {registerHooks,syncBuiltinESMExports} from 'node:module';
import {fileURLToPath} from 'node:url';
import {appServerArgs,fixtureRoot,record} from './usage-lifecycle-node.mjs';

const root=fixtureRoot(), dataDir=path.join(root,'state');
const cliFixture=fileURLToPath(new URL('./usage-lifecycle-node.mjs',import.meta.url));
const config=JSON.parse(fs.readFileSync(path.join(root,'installation.json'),'utf8'));
assert.equal(process.argv[2],path.join(root,'installation.json'));
assert.equal(config.dataDir,dataDir);
assert.equal(config.codexPath,process.execPath);
assert.equal(config.bridgeRoot,path.join(root,'bridge'));
const allowedEndpoint=process.platform==='win32'
  ?'\\\\.\\pipe\\dsh-gpt-companion-'+createHash('sha256').update(dataDir.toLowerCase()).digest('hex').slice(0,32)
  :path.join(dataDir,'worker.sock');
function blocked(operation) {
  record(root,'blocked',operation);
  throw Error('Forbidden in isolated quota fixture: '+operation);
}
const spawn=children.spawn;
children.spawn=(exe,args,options)=>{
  if(exe!==process.execPath || JSON.stringify(args)!==JSON.stringify(appServerArgs) || options?.shell || options?.detached)blocked('spawn');
  return spawn(process.execPath,[cliFixture,...args],options);
};
for(const op of ['exec','execFile','execSync','execFileSync','spawnSync','fork'])children[op]=()=>blocked(op);
const listen=net.Server.prototype.listen;
net.Server.prototype.listen=function(endpoint,...args){
  if(endpoint!==allowedEndpoint)blocked('listen');
  return listen.call(this,endpoint,...args);
};
net.Socket.prototype.connect=function(){return blocked('connect');};
globalThis.fetch=async()=>blocked('fetch');
syncBuiltinESMExports();

// Replace only the bridge I/O boundary: tests never import the damaged
// shared bridge protocol or consult an installed DSH configuration.
const bridgeURL=new URL('../../runtime/companion-bridge.mjs',import.meta.url).href;
registerHooks({load(url,context,nextLoad){
  if(url!==bridgeURL)return nextLoad(url,context);
  return {format:'module',shortCircuit:true,source:`
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import path from 'node:path';
    import {fixtureRoot,record} from ${JSON.stringify(new URL('./usage-lifecycle-node.mjs',import.meta.url).href)};
    export function readBridgeQuota(config) {
      const root=fixtureRoot();
      assert.equal(config.bridgeRoot,path.join(root,'bridge'));
      record(root,'bridge');
      return JSON.parse(fs.readFileSync(path.join(config.bridgeRoot,'quota.json'),'utf8'));
    }
  `};
}});
