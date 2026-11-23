import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {projectRoot} from '../../scripts/lib/project-paths.mjs';
import {BUSINESS_CLIENT_HEADER,BUSINESS_CLIENT_CAPABILITY,businessClientHeaders} from '../../src/shared/business-client.js';

test('business capability headers merge object, Headers and tuple inputs without losing content types',()=>{
 for(const input of [{[BUSINESS_CLIENT_HEADER.toLowerCase()]:'old','Content-Type':'image/png'},new Headers({[BUSINESS_CLIENT_HEADER]:'old','Content-Type':'image/png'}),[[BUSINESS_CLIENT_HEADER,'old'],['Content-Type','image/png']]]){
  const result=businessClientHeaders(input),headers=new Headers(result);
  assert.equal(headers.get(BUSINESS_CLIENT_HEADER),BUSINESS_CLIENT_CAPABILITY);assert.equal(headers.get('Content-Type'),'image/png');
  assert.equal(Object.keys(result).filter(name=>name.toLowerCase()===BUSINESS_CLIENT_HEADER.toLowerCase()).length,1);
 }
});

const bundle=(await build({entryPoints:['src/app/cloud-client.js'],bundle:true,write:false,format:'iife',globalName:'Cloud',logLevel:'silent',plugins:[{name:'public-seed',setup(builder){builder.onResolve({filter:/business-data\.js$/},()=>({path:projectRoot+'/src/shared/cloud-seed.js'}));}}]})).outputFiles[0].text;
test('cloud transport sends capability on reads, JSON commands and binary uploads',async t=>{
 const dom=new JSDOM('',{url:'https://client-capability.test',runScripts:'outside-only'});t.after(()=>dom.window.close());
 const calls=[];dom.window.fetch=async(path,options)=>{calls.push({path,options});return Response.json({ok:true});};dom.window.eval(bundle);
 await dom.window.Cloud.cloudRequest('/api/state');
 await dom.window.Cloud.cloudRequest('/api/commands',{type:'test'});
 const bytes=new Uint8Array([1,2,3]);await dom.window.Cloud.cloudRequest('/api/images',undefined,{method:'POST',headers:new Headers({'Content-Type':'image/png'}),body:bytes});
 for(const call of calls)assert.equal(new Headers(call.options.headers).get(BUSINESS_CLIENT_HEADER),BUSINESS_CLIENT_CAPABILITY);
 assert.equal(new Headers(calls[0].options.headers).has('Content-Type'),false);
 assert.equal(new Headers(calls[1].options.headers).get('Content-Type'),'application/json');assert.deepEqual(JSON.parse(calls[1].options.body),{type:'test'});
 assert.equal(new Headers(calls[2].options.headers).get('Content-Type'),'image/png');assert.equal(calls[2].options.body,bytes);
});
