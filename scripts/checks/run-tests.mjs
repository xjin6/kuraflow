import {readdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {projectRoot} from '../lib/project-paths.mjs';

async function collect(directory){
  const entries=await readdir(directory,{withFileTypes:true}),files=[];
  for(const entry of entries){
    const file=path.join(directory,entry.name);
    if(entry.isDirectory())files.push(...await collect(file));
    else if(entry.isFile()&&entry.name.endsWith('.test.mjs'))files.push(file);
  }
  return files;
}

// Discover each test file once, including root-level business regressions.
// Do not compose npm groups: test:flow also names a frontend test explicitly.
const files=[...new Set(await collect(path.join(projectRoot,'tests')))].sort();
if(!files.length)throw new Error('No test files found.');
const options=process.argv.slice(2);
if(options.length===1&&options[0]==='--list'){
  console.log(files.map(file=>path.relative(projectRoot,file).split(path.sep).join('/')).join('\n'));
}else{
  if(options.some(option=>!/^--test-[a-z-]+(?:=.*)?$/.test(option)))throw new Error('Use --list or Node test options in --test-option=value form.');
  // The initializer uses exclusive creation (wx), preserving existing seeds.
  await import('../dev/setup-local-data.mjs');
  console.log(`Running ${files.length} test files once (root, frontend, backend, and Flow).`);
  process.exitCode=await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--test',...options,...files],{cwd:projectRoot,stdio:'inherit',windowsHide:true});
    child.once('error',reject);
    child.once('exit',(code,signal)=>resolve(signal?1:code??1));
  });
}
