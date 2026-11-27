const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../../src/frontend/terminal-menu.js'),'utf8');

function setup(options={}){
  const listeners={};
  const summary={focusCalls:0,focus(){this.focusCalls++;}};
  const menu={
    open:!!options.open,
    querySelector:selector=>selector==='summary'?summary:null,
  };
  const document={
    querySelector:selector=>{
      if(selector==='details.terminal-menu')return options.missingMenu?null:menu;
      if(selector==='dialog[open]')return options.openDialog||null;
      return null;
    },
    addEventListener(type,handler){listeners[type]=handler;},
  };
  vm.runInNewContext(source,{document});
  return {menu,summary,listeners};
}

test('outside pointerdown closes an open terminal menu',()=>{
  const {menu,listeners}=setup({open:true});
  listeners.pointerdown({target:{closest:()=>null}});
  assert.equal(menu.open,false);
});

test('playfield-style outside clicks close the menu',()=>{
  const {menu,listeners}=setup({open:true});
  listeners.pointerdown({target:{closest:selector=>selector==='.market-workspace'?{}:null}});
  assert.equal(menu.open,false);
});

test('clicks inside the menu leave it open',()=>{
  const {menu,listeners}=setup({open:true});
  listeners.pointerdown({target:{closest:selector=>selector==='.terminal-menu'?menu:null}});
  assert.equal(menu.open,true);
});

test('Escape closes the menu and restores focus when no dialog is open',()=>{
  const {menu,summary,listeners}=setup({open:true});
  let prevented=false;
  listeners.keydown({key:'Escape',preventDefault(){prevented=true;}});
  assert.equal(menu.open,false);
  assert.equal(prevented,true);
  assert.equal(summary.focusCalls,1);
});

test('Escape leaves the menu open while a dialog owns the key',()=>{
  const {menu,summary,listeners}=setup({open:true,openDialog:{}});
  listeners.keydown({key:'Escape',preventDefault(){}});
  assert.equal(menu.open,true);
  assert.equal(summary.focusCalls,0);
});
