import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {syncMobileShell} from '../../src/ui/mobile-shell.js';

test('mobile shell keeps menu accessibility state and focus synchronized',t=>{
  const dom=new JSDOM('<div id="app"><div class="app-shell"><aside class="sidebar"><button class="nav-item active">当前页</button></aside><button class="menu-button">菜单</button></div></div>',{pretendToBeVisual:true});
  t.after(()=>dom.window.close());
  const root=dom.window.document.getElementById('app'),shell=root.querySelector('.app-shell'),sidebar=root.querySelector('.sidebar'),trigger=root.querySelector('.menu-button');

  syncMobileShell(root,true,{focus:true});
  assert.equal(shell.classList.contains('mobile-open'),true);
  assert.equal(sidebar.id,'portal-sidebar');
  assert.equal(trigger.getAttribute('aria-expanded'),'true');
  assert.equal(trigger.getAttribute('aria-controls'),'portal-sidebar');
  assert.equal(dom.window.document.activeElement,sidebar.querySelector('.nav-item'));

  syncMobileShell(root,false,{focus:true});
  assert.equal(shell.classList.contains('mobile-open'),false);
  assert.equal(trigger.getAttribute('aria-expanded'),'false');
  assert.equal(dom.window.document.activeElement,trigger);
});

test('mobile shell synchronization is safe before the application shell mounts',()=>{
  const dom=new JSDOM('<div id="app"></div>');
  assert.doesNotThrow(()=>syncMobileShell(dom.window.document.getElementById('app'),true,{focus:true}));
  dom.window.close();
});
