import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import {projectRoot} from '../../scripts/lib/project-paths.mjs';

const portals=['platform','kitchen','store'];
const pngSize=buffer=>({width:buffer.readUInt32BE(16),height:buffer.readUInt32BE(20)});

test('three portals have unique install identities but the same approved Japanese display name',async()=>{
  const manifests=await Promise.all(portals.map(async portal=>JSON.parse(await fs.readFile(path.join(projectRoot,'public/manifests',`kuraflow-${portal}.webmanifest`),'utf8'))));
  assert.deepEqual(manifests.map(item=>item.name),['倉流','倉流','倉流']);
  assert.equal(new Set(manifests.map(item=>item.id)).size,3);
  assert.equal(new Set(manifests.map(item=>item.start_url)).size,3);
  for(const manifest of manifests){
    assert.equal(manifest.scope,'/');assert.equal(manifest.display,'standalone');
    assert.deepEqual(manifest.icons.map(icon=>icon.sizes),['192x192','512x512']);
    for(const icon of manifest.icons){
      const file=await fs.readFile(path.join(projectRoot,icon.src.slice(1))),size=Number(icon.sizes.split('x')[0]);
      assert.deepEqual(pngSize(file),{width:size,height:size});
    }
  }
});
