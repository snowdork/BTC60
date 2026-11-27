const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');

function setup(){
  const listeners=new Map();
  const body={children:[],append(node){this.children.push(node);}};
  const account={user:{id:1},predictions:[],contestWallet:null};
  const context={
    window:{
      Predict60Account:account,
      matchMedia:()=>({matches:true}),
      addEventListener(type,fn){(listeners[type]||(listeners[type]=[])).push(fn);},
    },
    document:{
      body,
      hidden:false,
      createElement(tag){
        const node={
          tagName:tag,id:'',className:'',dataset:{},
          children:[],style:{setProperty(){}},
          classList:{
            values:new Set(),
            add(...names){names.forEach(name=>this.values.add(name));node.className=[...this.values].join(' ');},
            remove(...names){names.forEach(name=>this.values.delete(name));node.className=[...this.values].join(' ');},
          },
          setAttribute(key,value){this[key]=value;},
          querySelector(selector){
            if(selector==='#announce-eyebrow')return this._eyebrow||(this._eyebrow={textContent:''});
            if(selector==='#announce-title')return this._title||(this._title={textContent:''});
            if(selector==='#announce-message')return this._message||(this._message={textContent:''});
            if(selector==='#announce-detail')return this._detail||(this._detail={textContent:''});
            if(selector==='#announce-sprinkles')return this._layer||(this._layer={replaceChildren(){},append(){}});
            if(selector==='#announce-close')return this._close||(this._close={textContent:'',addEventListener(){}});
            return null;
          },
          addEventListener(type,fn){(this.handlers||(this.handlers={}))[type]=fn;},
          showModal(){this.open=true;},
          close(){this.open=false;this.handlers?.close?.();},
        };
        if(tag==='dialog')context._dialog=node;
        return node;
      },
      addEventListener(){},
    },
    Intl,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../src/frontend/splash.js'),'utf8'),context);
  return {
    account,
    emit:()=>listeners['account-update'].forEach(fn=>fn()),
    dialog:()=>context._dialog,
  };
}

test('hourly presence splash congratulates the free 10k bonus',()=>{
  const s=setup();
  s.account.contestWallet={hourBonusSplash:true};
  s.account.predictions=[];
  s.emit();
  assert.equal(s.dialog().open,true);
  assert.equal(s.dialog().querySelector('#announce-title').textContent,'Congrats!');
  assert.match(s.dialog().className,/\bhourly\b/);
});

test('newly settled predictions announce wins and losses after the first snapshot',()=>{
  const s=setup();
  s.account.contestWallet={hourBonusSplash:false};
  s.account.predictions=[{id:'old',settled_at:1,outcome:'up',side:'up',coin:'BTC',payout_cents:10000,cost_cents:5000}];
  s.emit();
  assert.equal(s.dialog(),undefined);
  s.account.predictions=[
    {id:'old',settled_at:1,outcome:'up',side:'up',coin:'BTC',payout_cents:10000,cost_cents:5000},
    {id:'win',settled_at:2,outcome:'up',side:'up',coin:'ETH',payout_cents:20000,cost_cents:8000},
  ];
  s.emit();
  assert.equal(s.dialog().open,true);
  assert.equal(s.dialog().querySelector('#announce-title').textContent,'Nice call!');
  assert.match(s.dialog().className,/\bwin\b/);
  s.dialog().close();
  s.account.predictions.push({id:'lose',settled_at:3,outcome:'down',side:'up',coin:'BTC',payout_cents:0,cost_cents:2500});
  s.emit();
  assert.equal(s.dialog().querySelector('#announce-title').textContent,'Not this time');
  assert.match(s.dialog().className,/\blose\b/);
});
