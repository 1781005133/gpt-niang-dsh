import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';import {deflateRawSync} from 'node:zlib';
import {runtimeFiles} from './runtime-files.mjs';import {compileNative} from './compile-native.mjs';import {crc32,inspectJavaScriptPackage} from '../src/core/archive.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2),option=name=>{const n=args.indexOf(name);return n<0?null:args[n+1];};
const output=path.resolve(option('--output')??path.join(root,'..','dist','javascript-beta')),dependencies=path.resolve(option('--runtime-root')??root),program=path.join(output,'dsh-gpt-companion'),pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json')));
const sourcePkg=JSON.parse(fs.readFileSync(path.join(dependencies,'package.json')));
const snapshot=args.includes('--candidate-working-tree');
if(snapshot&&option('--source-commit'))throw Error('A working-tree candidate cannot claim a Git source commit');
if(JSON.stringify(pkg.dependencies)!==JSON.stringify(sourcePkg.dependencies)||pkg.devDependencies.electron!==sourcePkg.devDependencies.electron)throw Error('Runtime dependency versions differ from source');
if(!/^\d+\.\d+\.\d+-beta\.\d+$/.test(pkg.version))throw Error('This builder is restricted to explicitly versioned Beta releases');
if(fs.existsSync(output))throw Error('Output already exists; choose a new output directory');
if(output===path.dirname(output)||output===root||root.startsWith(output+path.sep)||output.startsWith(root+path.sep))throw Error('Unsafe build output location');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const walk=directory=>fs.readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(entry=>{
 if(entry.isSymbolicLink())throw Error('Build source contains a directory link');
 const file=path.join(directory,entry.name);return entry.isDirectory()?walk(file):entry.isFile()?[file]:[];
});
fs.mkdirSync(program,{recursive:true});
const files=new Set();
const copy=(from,name)=>{const to=path.join(program,...name.split('/'));fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to);files.add(name);};
for(const folder of ['src','ui','native','assets','runtime','shared','.codex-plugin'])for(const file of walk(path.join(root,folder))){if(folder==='native'&&!/\.(cs|cpp|h|txt)$/i.test(file))continue;copy(file,path.relative(root,file).split(path.sep).join('/'));}
for(const name of ['package.json','package-lock.json','LICENSE','.mcp.json','README.md','UPSTREAM-README.md'])copy(path.join(root,name),name);
const sourceSnapshotSha256=snapshot?hash([...files].sort().map(name=>name+'\t'+hash(fs.readFileSync(path.join(program,name)))).join('\n')):undefined;
for(const name of runtimeFiles(dependencies,{platform:'win32',arch:'x64'}))copy(path.join(dependencies,...name.split('/')),name);
// Rebuild all four independent helpers with the installed MSVC/Windows SDK.
// An explicit --native-input remains available for reproducible supplied builds.
compileNative(root,path.join(program,'native'),{inputDll:option('--native-input'),sdkVersion:option('--sdk-version')});
for(const name of ['DSHDragon.Native.exe','DSHDragon.Setup.exe','DSHDragon.Start.exe','DSHDragon.Input.dll'])files.add('native/'+name);
const commands={
 '安装独立龙娘.cmd':'@echo off\r\nchcp 65001 >nul\r\nsetlocal DisableDelayedExpansion\r\nset ELECTRON_RUN_AS_NODE=1\r\n"%~dp0node_modules\\electron\\dist\\electron.exe" "%~dp0src\\setup-entry.mjs" %*\r\nset "result=%errorlevel%"\r\npause\r\nexit /b %result%\r\n',
 '打开独立龙娘.cmd':'@echo off\r\nsetlocal DisableDelayedExpansion\r\nset ELECTRON_RUN_AS_NODE=1\r\n"%~dp0node_modules\\electron\\dist\\electron.exe" "%~dp0src\\setup-entry.mjs" --open\r\nif errorlevel 1 pause\r\n',
 '重启独立龙娘.cmd':'@echo off\r\nchcp 65001 >nul\r\nsetlocal DisableDelayedExpansion\r\nset ELECTRON_RUN_AS_NODE=1\r\n"%~dp0node_modules\\electron\\dist\\electron.exe" "%~dp0src\\setup-entry.mjs" --restart\r\nset "result=%errorlevel%"\r\nif not "%result%"=="0" pause\r\nexit /b %result%\r\n',
 '停用独立龙娘.cmd':'@echo off\r\nchcp 65001 >nul\r\nsetlocal DisableDelayedExpansion\r\nset ELECTRON_RUN_AS_NODE=1\r\n"%~dp0node_modules\\electron\\dist\\electron.exe" "%~dp0src\\setup-entry.mjs" --disable\r\npause\r\n',
};
for(const [name,text]of Object.entries(commands)){fs.writeFileSync(path.join(program,name),text);files.add(name);}
const notice='GPT 龙娘 · DSH 独立版｜Windows x64 Beta 预发行。\r\n请完整解压到普通本地目录运行；勿从带 Low 完整性标签的开发目录直接启动，也不要提权或关闭 Chromium 沙箱。\r\n安装器只更新独立龙娘。重启命令只适用于正在运行的已安装独立龙娘，不会重启 DSH 或 Codex。\r\n桌面升级包不包含或更新 DSH 桥接插件；已配好的桥接可继续使用。\r\n真实账号、音频设备、跨屏及登录启动未做全面验收。\r\n角色素材仅限非商业个人副本，许可和原作者署名随包保留。\r\n';
const candidateNotice='独立 Beta.4 适配候选，尚未安装或发布。\r\n请完整解压到普通本地目录；勿在带 Low 完整性标签的开发目录直接运行，也不要提权或关闭 Chromium 沙箱。\r\n本包重启只适用于已正常安装并运行的独立龙娘；不重启 DSH，不重新注册启动任务。\r\n安装、真实桌宠的重启、声卡听感、真实账号及跨屏场景均未随打包步骤验收。\r\n角色素材仅限非商业个人副本，许可与原作者署名随包保留。\r\n';
fs.writeFileSync(path.join(program,'DEVELOPMENT-NOTICE.txt'),snapshot?candidateNotice:notice);files.add('DEVELOPMENT-NOTICE.txt');
const commit=snapshot?null:(option('--source-commit')??execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true}).trim());
if(!snapshot&&!/^[a-f0-9]{40}$/.test(commit))throw Error('Invalid source commit');
const sourceIdentity={sourceCommit:commit,sourceSnapshotSha256};
fs.writeFileSync(path.join(program,'BUILD-INFO.json'),JSON.stringify({name:pkg.name,version:pkg.version,architecture:'javascript-electron',channel:'beta',...sourceIdentity,upstreamCommit:'285cb464ebc700be640ecc6a7be4ca3a05ba5371',upstreamPortCommit:'41e324e9f2a8fbd7a8a4348e5fff7275cbe267b6',upstreamReleaseSha256:'83085ec3661e654fc06d731ba2b39880412752af11fc15cc637f9b4276e70aba',bridgeProtocolSha256:hash(fs.readFileSync(path.join(root,'shared','bridge-protocol.mjs'))),platform:'win32',arch:'x64'},null,2)+'\n');files.add('BUILD-INFO.json');
const manifest={version:1,architecture:'javascript-electron',files:Object.fromEntries([...files].sort().map(name=>[name,hash(fs.readFileSync(path.join(program,name)))]))};
fs.writeFileSync(path.join(program,'integrity.json'),JSON.stringify(manifest,null,2)+'\n');files.add('integrity.json');
const archive=path.join(output,`dsh-gpt-companion-widget-v${pkg.version}-windows-js.zip`),fd=fs.openSync(archive,'wx'),central=[];let offset=0;
try{
 for(const name of [...files].sort()){
  const bytes=fs.readFileSync(path.join(program,name)),packed=deflateRawSync(bytes,{level:6}),raw=Buffer.from(name),crc=crc32(bytes),local=Buffer.alloc(30),directory=Buffer.alloc(46);
  local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800,6);local.writeUInt16LE(8,8);local.writeUInt16LE(0x21,12);local.writeUInt32LE(crc,14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(bytes.length,22);local.writeUInt16LE(raw.length,26);
  directory.writeUInt32LE(0x02014b50);directory.writeUInt16LE(20,4);directory.writeUInt16LE(20,6);directory.writeUInt16LE(0x800,8);directory.writeUInt16LE(8,10);directory.writeUInt16LE(0x21,14);directory.writeUInt32LE(crc,16);directory.writeUInt32LE(packed.length,20);directory.writeUInt32LE(bytes.length,24);directory.writeUInt16LE(raw.length,28);directory.writeUInt32LE(offset,42);
  fs.writeSync(fd,local);fs.writeSync(fd,raw);fs.writeSync(fd,packed);central.push(directory,raw);offset+=local.length+raw.length+packed.length;
 }
 const table=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.size,8);end.writeUInt16LE(files.size,10);end.writeUInt32LE(table.length,12);end.writeUInt32LE(offset,16);fs.writeSync(fd,table);fs.writeSync(fd,end);
}finally{fs.closeSync(fd);}
const archiveBytes=fs.readFileSync(archive),verified=inspectJavaScriptPackage(archiveBytes,pkg.version);
for(const file of verified)if(/(?:^|\/)(?:installation\.json|settings\.json|auth\.json|runtime\.json|presence\.json|candidate-state|bench-state|electron-profile)(?:\/|$)/i.test(file.name)||/\.bak$/.test(file.name))throw Error('Private state was included in the release');
const sum=hash(archiveBytes);fs.writeFileSync(path.join(output,'SHA256SUMS.txt'),sum+'  '+path.basename(archive)+'\n');
const result={ok:true,version:pkg.version,channel:'beta',...sourceIdentity,files:files.size,bytes:archiveBytes.length,sha256:sum,archive,program,privateStateIncluded:false};fs.writeFileSync(path.join(output,'package-verification.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
