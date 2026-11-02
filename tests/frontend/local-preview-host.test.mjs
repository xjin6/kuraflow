import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import http from 'node:http';

test('private static preview serves loopback hosts and rejects foreign host headers',async t=>{
  const child=spawn(process.execPath,['scripts/dev/server.mjs'],{cwd:new URL('../../',import.meta.url),env:{...process.env,PORT:'0'},stdio:['ignore','pipe','pipe']});
  t.after(()=>child.kill('SIGTERM'));
  const port=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Preview server startup timed out')),10000);let log='';
    child.once('error',error=>{clearTimeout(timer);reject(error);});
    child.once('exit',code=>{clearTimeout(timer);reject(Error('Preview exited before listening: '+code));});
    child.stdout.on('data',chunk=>{log+=chunk;const match=log.match(/http:\/\/127\.0\.0\.1:(\d+)/);if(match){clearTimeout(timer);resolve(Number(match[1]));}});
  });
  const request=host=>new Promise((resolve,reject)=>{
    http.get({hostname:'127.0.0.1',port,path:'/',headers:{Host:host}},res=>{let body='';res.setEncoding('utf8');res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({status:res.statusCode,body}));}).on('error',reject);
  });
  for(const host of [`127.0.0.1:${port}`,`localhost:${port}`]){const result=await request(host);assert.equal(result.status,200);assert.match(result.body,/<html/);}
  for(const host of [`attacker.example:${port}`,`localhost.attacker.example:${port}`,`127.0.0.1:${port+1}`]){const result=await request(host);assert.equal(result.status,403);assert.equal(result.body,'Local preview only');}
});
