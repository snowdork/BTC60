const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../../src/frontend/app.js'),'utf8');

test('segments expose prediction, result, and upcoming details actions without nested buttons',()=>{
  const markets=[{id:'60-0',minutes:60,status:'open'},{id:'30-0',minutes:30,status:'settled'},{id:'15-0',minutes:15,status:'queued'}].map(m=>({...m,start:'12:00',end:'13:00',strike:100,close:101}));
  const icons=[{},{},{}];
  const grid={innerHTML:'',dataset:{},querySelectorAll:selector=>selector==='.tier-coin-icon'?icons:[]};
  const start=source.indexOf('function renderMarkets(');
  const end=source.indexOf('  /** Estimate the selected interval',start);
  vm.runInNewContext(source.slice(start,end)+';renderMarkets(true);',{
    markets,market:markets[0],marketsStructureKey:'',marketsStructureSignature:()=>'x',$:()=>grid,marketElements:new Map(),window:{PredictSegmentCard:require('../../src/frontend/segment-card.js'),PredictModel:{coin:{feed:'coinbase',icon:'assets/coins/eth.svg',symbol:'ETH'},MARKET_DURATIONS:[60,15,30,5]}},
    outcome:()=> 'up',price:String,renderSegmentPredictions(){},renderChances(){}
  });
  assert.match(grid.innerHTML,/data-segment-action="60-0"[^>]*>[\s\S]*?<span class="segment-action-label">Predict<\/span><\/button>/);
  assert.match(grid.innerHTML,/data-segment-action="30-0"[^>]*>[\s\S]*?<span class="segment-action-label">Result<\/span><\/button>/);
  assert.match(grid.innerHTML,/data-segment-action="15-0"[^>]*>[\s\S]*?<span class="segment-action-label">Details<\/span><\/button>/);
  for(const minutes of [60,30,15])assert.ok(grid.innerHTML.includes(`<span>${minutes}m</span>`));
  assert.ok(icons.every(icon=>icon.src==='assets/coins/eth.svg'&&icon.alt==='ETH'));
  assert.equal((grid.innerHTML.match(/data-segment-action=/g)||[]).length,9);
  assert.equal((grid.innerHTML.match(/aria-controls="prediction-dialog"/g)||[]).length,9);
});

function predictNowHarness({place}){
  const start=source.indexOf("  $('prediction-form').addEventListener('submit'");
  const end=source.indexOf("  /** Show a winner badge",start);
  let submit;
  const nodes={
    'prediction-form':{addEventListener(_,fn){submit=fn;}},
    'submit-prediction':{disabled:false,textContent:'PREDICT UP · 55%'},
    'prediction-error':{textContent:''},
    stake:{value:'25'},
    'prediction-dialog':{open:true,close(){this.open=false;}},
  };
  const notes=[];
  const context={
    market:{id:'15-1',startsAt:1,endsAt:Date.now()+60000,start:'12:00',end:'12:15',minutes:15,strike:100},
    side:'up',submitting:false,account:{user:{id:1},place},
    window:{PredictModel:{coin:{symbol:'BTC'},hour:0,BETTING_CUTOFF_MS:5000}},crypto:{randomUUID:()=>'req-1'},
    health:()=>({ready:true}),currentQuote:()=>({cents:50,contracts:50,cost:25,payout:50,profit:25}),
    notify:message=>notes.push(message),highlightDirections(){},renderTicket(){},renderExecutionState(){},
    location:{href:''},$:id=>nodes[id],
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start,end)+';'+source.match(/function pastCutoff\([^\n]*/)[0],context);
  return {context,nodes,notes,submit:()=>submit({preventDefault(){}})};
}

test('Predict Now places the order directly from the predict pane, once per click',async()=>{
  const placed=[];let release;
  const h=predictNowHarness({place:order=>{placed.push(order);return new Promise(resolve=>{release=resolve;});}});
  const first=h.submit();
  assert.equal(h.nodes['submit-prediction'].textContent,'Saving prediction…');
  await h.submit();
  assert.equal(placed.length,1,'a second click while saving must not place another order');
  assert.equal(placed[0].side,'up');
  assert.equal(placed[0].budget,25);
  assert.equal(placed[0].requestId,'req-1');
  release();await first;
  assert.equal(h.nodes['prediction-dialog'].open,false);
  assert.equal(h.context.side,null);
  assert.equal(h.nodes.stake.value,'');
  assert.equal(h.context.submitting,false);
});

test('Predict Now keeps the pane open and shows the error when placing fails',async()=>{
  const h=predictNowHarness({place:async()=>{throw new Error('Insufficient credits');}});
  await h.submit();
  assert.equal(h.nodes['prediction-dialog'].open,true);
  assert.equal(h.nodes['prediction-error'].textContent,'Insufficient credits');
  assert.equal(h.context.submitting,false);
});

test('Predict Now refuses orders inside the final five-second cutoff',async()=>{
  let placed=0;
  const h=predictNowHarness({place:async()=>{placed++;}});
  h.context.market.endsAt=Date.now()+2000;
  await h.submit();
  assert.equal(placed,0);
  assert.match(h.notes[0],/Betting closed/);
});

test('segment action selects its market and opens the popup',()=>{
  const start=source.indexOf("$('market-grid').addEventListener('click'");
  const end=source.indexOf('  let directionHintTimer;',start);
  let click,rendered=0,opened=0;
  const dispatched=[],grid={dataset:{},addEventListener(_,fn){click=fn;}};
  const dialog={open:false,showModal(){this.open=true;opened++;}};
  const selected={id:'30-0',minutes:30,startsAt:1800000000000};
  const context={markets:[selected],market:null,side:'up',marketElements:new Map(),renderTicket(){rendered++;},
    window:{dispatchEvent(event){dispatched.push(event);}},CustomEvent:class{constructor(type,{detail}){this.type=type;this.detail=detail;}},
    $:id=>id==='market-grid'?grid:id==='prediction-dialog'?dialog:{close(){}}};
  vm.runInNewContext(source.slice(start,end),context);
  click({target:{closest:selector=>selector==='[data-market]'?{dataset:{market:'30-0'}}:{}}});
  assert.equal(context.market,selected);
  assert.equal(context.side,null);
  assert.equal(rendered,1);
  assert.equal(opened,1);
  assert.equal(grid.dataset.selection,'30-0:1800000000000');
  assert.equal(dispatched[0].type,'market-interval-select');
  assert.equal(dispatched[0].detail.minutes,30);
  assert.equal(dispatched[0].detail.startsAt,selected.startsAt);
});

test('segment direction shortcuts preselect Up or Down without placing an order',()=>{
 const start=source.indexOf("$('market-grid').addEventListener('click'");
 const end=source.indexOf('  let directionHintTimer;',start);
 let click;
 const grid={dataset:{},addEventListener(_,fn){click=fn;}};
 const dialog={open:false,showModal(){this.open=true;}};
 const selected={id:'15-0',status:'open',minutes:15,startsAt:1800000000000};
 const context={markets:[selected],market:null,side:null,marketElements:new Map(),renderTicket(){},
  window:{dispatchEvent(){}},CustomEvent:class{},$:id=>id==='market-grid'?grid:id==='prediction-dialog'?dialog:{close(){}}};
 vm.runInNewContext(source.slice(start,end),context);
 for(const side of ['up','down',null]){
  click({target:{closest:selector=>selector==='[data-market]'?{dataset:{market:'15-0'}}:selector==='[data-predict-side]'?(side?{dataset:{predictSide:side}}:null):selector==='[data-segment-action]'?{}:null}});
  assert.equal(context.side,side);
  assert.equal(context.market,selected);
  assert.equal(dialog.open,true);
 }
});

test('overview orders all four aligned tiers and exposes all twelve five-minute actions',()=>{
 const model=require('../../src/frontend/market-model.js');
 const markets=model.markets.map(m=>({...m}));
 const grid={innerHTML:'',dataset:{},querySelectorAll:()=>[]};
 const start=source.indexOf('function renderMarkets('),end=source.indexOf('  /** Estimate the selected interval',start);
 vm.runInNewContext(source.slice(start,end)+';renderMarkets(true);',{
  markets,market:markets[0],marketsStructureKey:'',marketsStructureSignature:()=>'x',$:()=>grid,marketElements:new Map(),window:{PredictSegmentCard:require('../../src/frontend/segment-card.js'),PredictModel:{coin:{symbol:'BTC'},MARKET_DURATIONS:[60,15,30,5]}},
  outcome:model.outcome,price:String,renderSegmentPredictions(){},renderChances(){}
 });
 assert.equal((grid.innerHTML.match(/data-market="5-\d+"/g)||[]).length,12);
 assert.deepEqual([...grid.innerHTML.matchAll(/class="tier" data-duration="(\d+)"/g)].map(match=>Number(match[1])),[60,15,30,5]);
 assert.match(grid.innerHTML,/role="group" aria-label="Twelve five-minute markets aligned with the hourly chart/);
 assert.equal((grid.innerHTML.match(/data-market="1-\d+"/g)||[]).length,0);
 for(let index=0;index<12;index++)assert.match(grid.innerHTML,new RegExp(`data-segment-action="5-${index}"`));
});

test('detail-predict opens open Interval markets that are not on the Hour grid',()=>{
  const start=source.indexOf("window.addEventListener('detail-predict'");
  const end=source.indexOf("window.addEventListener('coin-change'",start);
  let opened=0,rendered=0;
  const dialog={open:false,showModal(){this.open=true;opened++;},close(){this.open=false;}};
  const long={id:'240-1',minutes:240,status:'open',startsAt:Date.UTC(2026,11,6,4),start:'04:00',end:'08:00'};
  const listeners=[];
  const sandbox={markets:[],market:null,side:null,marketElements:new Map([['other',{card:{classList:{toggle(){}}}}]]),
    renderTicket(){rendered++;},
    $:id=>id==='prediction-dialog'?dialog:({classList:{toggle(){}}}),
    window:{addEventListener(type,fn){listeners.push([type,fn]);}}};
  vm.createContext(sandbox);vm.runInContext(source.slice(start,end),sandbox);
  const [,fn]=listeners.find(([type])=>type==='detail-predict');
  fn({detail:{id:long.id,startsAt:long.startsAt,market:long,side:'up'}});
  assert.equal(sandbox.market,long);
  assert.equal(sandbox.side,'up');
  assert.equal(dialog.open,true);
  assert.equal(opened,1);
  assert.equal(rendered,1);
});

test('detail-predict still opens the pane when ticket paint throws',()=>{
  const start=source.indexOf("window.addEventListener('detail-predict'");
  const end=source.indexOf("window.addEventListener('coin-change'",start);
  let opened=0;
  const dialog={open:false,showModal(){this.open=true;opened++;},close(){this.open=false;}};
  const long={id:'240-1',minutes:240,status:'open',startsAt:Date.UTC(2026,11,6,4)};
  const listeners=[];
  const sandbox={markets:[],market:null,side:null,marketElements:new Map(),
    renderTicket(){throw new Error('ticket paint failed');},
    $:id=>id==='prediction-dialog'?dialog:({classList:{toggle(){}}}),
    window:{addEventListener(type,fn){listeners.push([type,fn]);}}};
  vm.createContext(sandbox);vm.runInContext(source.slice(start,end),sandbox);
  const [,fn]=listeners.find(([type])=>type==='detail-predict');
  assert.throws(()=>fn({detail:{id:long.id,startsAt:long.startsAt,market:long,side:'down'}}));
  assert.equal(dialog.open,true);
  assert.equal(opened,1);
});

test('execution state disables live stake chips without a stale stakeButtons binding',()=>{
  const start=source.indexOf('  /** Wall time for live ticket odds');
  const end=source.indexOf('  /** Check whether an interval has reached',start);
  const stake=[];
  const stakePresets={querySelectorAll:()=>stake};
  for(let i=0;i<3;i++)stake.push({disabled:false});
  const nodes=new Map([
    ['up-chance',{textContent:''}],['down-chance',{textContent:''}],
    ['price-health',{textContent:''}],['history-health',{textContent:''}],
    ['execution-health',{textContent:'',style:{}}],['submit-prediction',{textContent:'',disabled:false,classList:{toggle(){}}}],
    ['stake',{disabled:false}],
    ['no-credits-banner',{hidden:true}],
  ]);
  const context={
    market:{status:'open',id:'15-1',startsAt:1},side:null,submitting:false,account:{ready:true,user:{id:1}},
    stakePresets,sideButtons:[{disabled:false},{disabled:false}],
    health:()=>({ready:true,age:0,reason:''}),renderCreditState:()=>false,renderLivePricing:()=>({cents:50}),
    budgetAvailable:()=>100,estimateChances:()=>({up:55,down:45}),
    window:{PredictModel:{feedMode:'live',isHistorical:false,spot:100,now:1,volatility:.01,historyStatus:'ready',calibrations:{},coin:{feed:'coinbase',symbol:'BTC'},estimateChances:()=>({up:55,down:45})},Predict60Category:{name:'Crypto'}},
    $:id=>nodes.get(id),
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start,end)+';renderExecutionState();',context);
  assert.equal(nodes.get('up-chance').textContent,'55%');
  assert.ok(stake.every(button=>button.disabled===false));
  vm.runInContext("side='up';renderExecutionState();",context);
  assert.equal(nodes.get('submit-prediction').textContent,'PREDICT UP · 55%');
  vm.runInContext("side='down';renderExecutionState();side=null;",context);
  assert.equal(nodes.get('submit-prediction').textContent,'PREDICT DOWN · 45%');
  context.market={status:'settled',id:'15-0',startsAt:0};
  vm.runInContext('renderExecutionState();',context);
  assert.ok(stake.every(button=>button.disabled===true));
});

test('five-minute Now scrolls the shared hourly timeline instead of an individual row',()=>{
 const start=source.indexOf("  $('market-grid').addEventListener('click',event=>{\n    const detail=");
 const end=source.indexOf("  window.addEventListener('detail-predict'",start);
 let click,scroll;
 const active={getBoundingClientRect:()=>({left:300})};
 const row={scrollLeft:0,querySelector:()=>active};
 const button={closest:()=>({querySelector:selector=>selector==='.tier-cards'?row:{offsetWidth:54}})};
 const timeline={scrollLeft:120,getBoundingClientRect:()=>({left:10}),scrollTo(options){scroll=options;}};
 const grid={addEventListener(_,handler){click=handler;}};
 vm.runInNewContext(source.slice(start,end),{$:id=>id==='market-grid'?grid:timeline});
 click({target:{closest:selector=>selector==='[data-tier-now]'?button:null}});
 assert.equal(scroll.left,344,'the active card stays clear of the pinned duration label');
 assert.equal(scroll.behavior,'smooth');
 assert.equal(row.scrollLeft,0);
});

test('coin switches keep the hour timeline scroll position',()=>{
 const start=source.indexOf('function renderMarkets(');
 const end=source.indexOf('  /** Estimate the selected interval',start);
 const hour=Date.UTC(2026,9,12,18);
 const markets=[60,15,30].flatMap(minutes=>[{id:`${minutes}-0`,minutes,status:'open',startsAt:hour,start:'18:00',end:'19:00'}])
  .concat(Array.from({length:12},(_,i)=>({id:`5-${i}`,minutes:5,status:i===2?'open':'queued',startsAt:hour+i*300000,start:'18:00',end:'18:05'})));
 let scrollLeft=240;
 const active={getBoundingClientRect:()=>({left:500})};
 const fiveTier={dataset:{duration:'5'},querySelector:()=>({offsetWidth:54})};
 const fiveRow={closest:()=>fiveTier,querySelector:sel=>sel==='.market-card.open'?active:null};
 const timeline={get scrollLeft(){return scrollLeft;},set scrollLeft(v){scrollLeft=v;},getBoundingClientRect:()=>({left:10})};
 const grid={innerHTML:'',dataset:{hour:String(hour)},offsetParent:{},querySelectorAll(selector){
  if(selector==='.tier-cards')return [fiveRow];
  if(selector==='.tier-coin-icon'||selector==='[data-market]')return [];
  return [];
 }};
 const model={coin:{symbol:'BTC',icon:'btc.svg'},displayHour:hour,hour:`BTC:live:${new Date(hour).toISOString()}`,MARKET_DURATIONS:[60,15,30,5]};
 vm.runInNewContext(source.slice(start,end)+`
  window.PredictModel.coin={symbol:'ETH',icon:'eth.svg'};
  window.PredictModel.hour='ETH:live:'+new Date(${hour}).toISOString();
  renderMarkets(true);
 `,{
  markets,market:markets[0],marketsStructureKey:'',marketsStructureSignature:()=>'x',$:id=>id==='market-grid'?grid:id==='hour-overview'?timeline:{},
  marketElements:new Map(),window:{PredictSegmentCard:require('../../src/frontend/segment-card.js'),PredictModel:model},
  outcome:()=>'up',price:String,renderSegmentPredictions(){},renderChances(){}
 });
 assert.equal(scrollLeft,240,'same UTC hour must not re-pan when only the coin changes');
 assert.equal(grid.dataset.hour,String(hour));
});

test('last-hour winner badge requires a finalized first-place result and clears on other states',()=>{
  const start=source.indexOf('function renderLastHourScore()');
  const end=source.indexOf('  /** Render account from',start);
  const nodes=new Map();
  const get=id=>{if(!nodes.has(id))nodes.set(id,{style:{},hidden:true});return nodes.get(id);};
  const account={user:{id:1},lastHourContest:{starts_at:1800000000,ends_at:1800003600,state:'final',rank:1,score_cents:27073}};
  const context={account,$:get};
  vm.createContext(context);
  vm.runInContext(source.slice(start,end),context);
  const render=()=>vm.runInContext('renderLastHourScore()',context);
  render();assert.equal(get('last-hour-winner').hidden,false);
  assert.match(get('last-hour-score').textContent,/\$C 270.73/);
  account.lastHourContest.state='awaiting_settlement';render();assert.equal(get('last-hour-winner').hidden,true);
  account.lastHourContest.state='final';account.lastHourContest.rank=2;render();assert.equal(get('last-hour-winner').hidden,true);
  account.lastHourContest=null;render();assert.equal(get('last-hour-winner').hidden,true);
});

test('available budget includes a pending hourly grant before the first play of the hour',()=>{
  const start=source.indexOf('function budgetAvailable(');
  const end=source.indexOf('  /** Show a transient',start);
  const market={startsAt:1800000000000,endsAt:1800003600000};
  const context={available:10000,market,
    account:{user:{id:1},contestWallet:{hourBonusPending:true,hourBonusCredits:10000},predictions:[]},
    window:{PredictSegmentCard:require('../../src/frontend/segment-card.js'),PredictModel:{coin:{symbol:'BTC'}}}};
  context.balance=()=>context.available;
  vm.createContext(context);vm.runInContext(source.slice(start,end),context);
  assert.equal(vm.runInContext('budgetAvailable()',context),20000);
  context.account.contestWallet.hourBonusPending=false;
  assert.equal(vm.runInContext('budgetAvailable()',context),10000);
  context.available=0;
  assert.equal(vm.runInContext('budgetAvailable()',context),0);
});

test('countdown updates visit pending predictions without scanning settled history',()=>{
  const start=source.indexOf('function activeBetCountdown(');
  const end=source.indexOf('  /** Paint a compact Active strip',start);
  const labels=new Map(),lookups=[];
  const pending={id:'pending',start:'12:00',end:'13:00',starts_at:1800000000,ends_at:1800003600};
  const history=Array.from({length:10000},()=>({get settled_at(){throw Error('Countdown scanned settled history');}}));
  const shared=require('../../src/frontend/market-model.js');
  const context={positions:history,pendingPositions:[pending],document:{hidden:false,getElementById:id=>{lookups.push(id);if(!labels.has(id))labels.set(id,{textContent:'',dataset:{}});return labels.get(id);}},
    money:String,price:String,
    window:{PredictModel:{formatRemaining:shared.formatRemaining,formatPlayBadge:String,coin:{symbol:'BTC'},feedMode:'live',spot:101},PredictSegmentCard:require('../../src/frontend/segment-card.js')}};
  vm.runInNewContext(source.slice(start,end)+';renderPendingTimes();',context);
  assert.deepEqual(lookups,['pending-time-pending','hud-active-time-pending','hud-active-move-pending','hud-active-item-pending']);
  assert.match(labels.get('pending-time-pending').textContent,/12:00–13:00 UTC/);
  assert.match(labels.get('pending-time-pending').textContent,/left|Awaiting settlement/);
  assert.match(labels.get('hud-active-time-pending').textContent,/Settling|\d/);
});

test('active bets HUD lists open predictions with side and stake',()=>{
  const start=source.indexOf('function activeBetCountdown(');
  const end=source.indexOf('  /** Render positions',start);
  const nodes=new Map(),created=[];
  const node=()=>({hidden:false,textContent:'',dataset:{},style:{setProperty(){}},listeners:{},childNodes:{length:0},
    replaceChildren(...kids){this.children=kids;this.childNodes={length:kids.length};},children:[],
    addEventListener(name,fn){this.listeners[name]=fn;},append(...kids){this.children.push(...kids);},
    setAttribute(){},click(){this.listeners.click?.();}});
  ['active-bets','active-bets-list','active-bets-count','show-detail'].forEach(id=>nodes.set(id,node()));
  const pending=[
    {id:'a',coin:'BTC',side:'up',strike:100,minutes:15,cost:12.5,cost_cents:1250,starts_at:1800000000,ends_at:Math.floor(Date.now()/1000)+120,start:'12:00',end:'12:15',marketId:'15-1'},
    {id:'b',coin:'ETH',side:'down',minutes:60,cost:40,cost_cents:4000,starts_at:1800000000,ends_at:Math.floor(Date.now()/1000)+600,start:'12:00',end:'13:00',marketId:'60-0'},
  ];
  const dispatched=[];
  class FakeEvent{constructor(type,{detail}={}){this.type=type;this.detail=detail;}}
  const context={
    pendingPositions:pending,account:{user:{id:1}},money:v=>`${v} credits`,price:v=>`$${v}`,
    document:{createElement(tag){const el=node();el.tagName=tag;created.push(el);return el;},getElementById:()=>null},
    CustomEvent:FakeEvent,
    window:{PredictModel:{formatPlayBadge:m=>`${m}m`,formatRemaining:()=>'2m',coin:{symbol:'BTC'},feedMode:'live',spot:101.5},PredictSegmentCard:require('../../src/frontend/segment-card.js'),dispatchEvent(event){dispatched.push(event);},CustomEvent:FakeEvent},
    $:id=>nodes.get(id),
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start,end)+'\nrenderActiveBets();',context);
  assert.equal(nodes.get('active-bets').hidden,false);
  assert.equal(nodes.get('active-bets-count').textContent,'2');
  assert.equal(nodes.get('active-bets-list').children.length,2);
  const firstButton=nodes.get('active-bets-list').children[0].children.find(child=>child.tagName==='button');
  assert.match(firstButton.className,/hud-active-item up/);
  const identity=button=>button.children.find(child=>child.className==='hud-trend-meta').children.find(child=>child.className==='hud-chip-identity');
  const btcIdentity=identity(firstButton);
  assert.equal(btcIdentity.children.find(child=>child.className==='interval-clock hud-chip-clock').dataset.duration,'15');
  assert.equal(btcIdentity.children.find(child=>child.className==='hud-chip-coin-fallback').textContent,'BTC');
  const moveOf=button=>button.children.find(child=>child.className==='hud-trend-meta').children.find(child=>child.className==='hud-trend-move');
  assert.equal(moveOf(firstButton).textContent,'↑ +1.50%','the selected coin shows its live move since start');
  assert.equal(moveOf(firstButton).dataset.direction,'up');
  assert.match(firstButton.title,/Price ↑ \+1\.50% since start \(\$100 → \$101\.5\)/);
  const ethButton=nodes.get('active-bets-list').children[1].children.find(child=>child.tagName==='button');
  assert.equal(moveOf(ethButton).hidden,true,'other coins have no live spot, so no move is shown');
  firstButton.listeners.click();
  assert.equal(dispatched[0].type,'market-interval-select');
  assert.equal(dispatched[0].detail.minutes,15);
});

test('account updates refresh pending countdowns and remove settled or signed-out predictions',()=>{
  const start=source.indexOf('function renderAccount()');
  const end=source.indexOf("  window.addEventListener('account-update'",start);
  const prediction={id:'one',coin:'BTC',market_id:'60-0',mode:'contest',starts_at:1800000000,ends_at:1800003600,cost_cents:100,settled_at:null};
  const context={account:{user:{id:1},predictions:[prediction]},pendingPositions:[],predictionIndex:new Map(),
    predictionKey:(...parts)=>parts.join(':'),$:()=>({}),renderLastHourScore(){},renderActiveBets(){},renderPredictionTrend(){},renderSegmentPredictions(){},renderPositions(){},renderTicket(){}};
  vm.createContext(context);vm.runInContext(source.slice(start,end),context);
  context.renderAccount();assert.equal(context.pendingPositions.length,1);
  assert.equal(context.pendingPositions[0].id,'one');
  prediction.settled_at=1800003601;
  context.renderAccount();assert.equal(context.pendingPositions.length,0);
  assert.equal(context.predictionIndex.size,1,'settled results remain available in the segment index');
  context.account.user=null;
  context.renderAccount();assert.equal(context.pendingPositions.length,0);
  assert.equal(context.predictionIndex.size,0);
});

test('pending and upcoming cards share the placeholder layout without invented prices',()=>{
  const markets=['queued','settled'].map((status,i)=>({id:`15-${i}`,minutes:15,status,start:'12:00',end:'12:15',strike:100,close:null}));
  const grid={innerHTML:'',dataset:{},querySelectorAll:()=>[]};
  const start=source.indexOf('function renderMarkets('),end=source.indexOf('  /** Estimate the selected interval',start);
  vm.runInNewContext(source.slice(start,end)+';renderMarkets(true);',{
    markets,market:markets[0],marketsStructureKey:'',$:()=>grid,marketElements:new Map(),outcome(){throw Error('No result without close');},
    marketsStructureSignature:()=>'force',
    price:String,renderSegmentPredictions(){},renderChances(){},window:{PredictSegmentCard:require('../../src/frontend/segment-card.js'),PredictModel:{coin:{},MARKET_DURATIONS:[60,15,30,5]}}
  });
  assert.equal((grid.innerHTML.match(/data-detail-strike class="segment-benchmark-price">—/g)||[]).length,2);
  assert.equal((grid.innerHTML.match(/data-detail-price class="segment-current-price">—/g)||[]).length,2);
  assert.match(grid.innerHTML,/UPCOMING/);assert.match(grid.innerHTML,/PENDING/);
  assert.equal((grid.innerHTML.match(/class="detail-range"/g)||[]).length,2);
  assert.equal((grid.innerHTML.match(/class="segment-action"/g)||[]).length,2);
});

test('segment refresh preserves stable DOM values and clears stale live movement',()=>{
  let writes=0;
  const node=()=>{
    const values={textContent:'',className:'',hidden:true,disabled:false,alt:'',src:''},attrs=new Map();
    const element={dataset:new Proxy({},{set(target,key,value){writes++;target[key]=value;return true;}}),
      style:new Proxy({},{set(target,key,value){writes++;target[key]=value;return true;}}),
      getAttribute:key=>attrs.get(key),setAttribute(key,value){writes++;attrs.set(key,value);}};
    for(const key of Object.keys(values))Object.defineProperty(element,key,{get:()=>values[key],set:value=>{writes++;values[key]=value;}});
    return element;
  };
  const nodes=()=>Object.fromEntries(['price','up','down','action','direction','change','arrow','reference','coin','coinName','strike','countdown','chances','summary','movement','now'].map(key=>[key,node()]));
  const open={id:'open',status:'open',strike:100},settled={id:'settled',status:'settled',strike:100,close:99};
  const live=nodes(),closed=nodes(),marketElements=new Map([['open',live],['settled',closed]]);
  const shared=require('../../src/frontend/market-model.js');
  const model={coin:{feed:'coinbase',symbol:'BTC',name:'Bitcoin'},feedMode:'live',feedConnection:'connected',priceUpdatedAt:100000,spot:101,now:100000,
    DEFAULT_MAX_PRICE_AGE_MS:15000,MAX_FUTURE_QUOTE_SKEW_MS:5000,BETTING_CUTOFF_MS:5000,formatCountdown:shared.formatCountdown,
    dataStatus:()=>({ready:true}),estimateChances:m=>m.status==='settled'?{up:0,down:100}:{up:60,down:40}};
  const start=source.indexOf('function renderChances()'),end=source.indexOf('  /** Render segment predictions',start);
  const context={window:{PredictSegmentCard:require('../../src/frontend/segment-card.js'),PredictModel:model},markets:[open,settled,{id:'queued'}],marketElements,Date:{now:()=>100000},
    renderStatusLine(){},renderExecutionState(){},price:String,
    settlementBenchmarks:m=>m.status==='settled'&&Number.isFinite(m.close)?{strike:m.strike,close:m.close}:null,
    setText(element,value){if(element.textContent!==value)element.textContent=value;}};
  vm.createContext(context);vm.runInContext(source.slice(start,end),context);
  const render=()=>vm.runInContext('renderChances()',context);
  render();assert.equal(live.price.textContent,'101');assert.equal(live.price.dataset.direction,'up');
  assert.equal(live.change.textContent,'Up +1.00%');assert.equal(closed.price.dataset.direction,'down');
  const initialWrites=writes;render();assert.equal(writes,initialWrites,'Unchanged ticks must not rewrite DOM attributes');
  model.feedConnection='disconnected';render();assert.equal(live.price.textContent,'—');assert.equal(live.direction.hidden,true);
  model.dataStatus=()=>({ready:false,reason:'Price feed disconnected'});render();assert.equal(live.action.disabled,false);assert.equal(live.up.disabled,false);assert.equal(closed.action.disabled,false);assert.equal(live.action.title,'Price feed disconnected');
  assert.equal(live.price.dataset.direction,'');assert.equal(closed.price.textContent,'99');assert.equal(closed.direction.hidden,false);
});

test('mixed completed results style win and loss separately and clear on pending state',()=>{
  const element=()=>({children:[],classList:{toggle(){}},removeAttribute(){},setAttribute(){},
    append(...kids){this.children.push(...kids);},
    replaceChildren(...children){this.children=children;},set textContent(value){this.children=[value];},
    get textContent(){return this.children.map(child=>typeof child==='string'?child:child.textContent||'').join('');}});
  const stamp=element(),container=element();
  const saved=[{settled_at:1,outcome:'up',side:'up',cost_cents:10000,payout_cents:15152,cents:50},
    {settled_at:1,outcome:'up',side:'down',cost_cents:25000,payout_cents:0,cents:50}];
  const start=source.indexOf('function renderSegmentPredictions()'),end=source.indexOf('  /** Render markets',start);
  const context={markets:[{id:'15-0',status:'settled'}],marketElements:new Map([['15-0',{predictions:container,card:{querySelector:()=>stamp}}]]),
    segmentPredictions:()=>saved,document:{createElement:element},currency:{format:value=>value.toFixed(2)},money:value=>value.toFixed(2)+' credits',shares:value=>String(value)};
  vm.createContext(context);vm.runInContext(source.slice(start,end),context);
  const render=()=>vm.runInContext('renderSegmentPredictions()',context);
  render();assert.deepEqual(Array.from(stamp.children,child=>child.textContent),['Win +51.52','Loss −250.00']);
  assert.equal(stamp.children[0].className,'segment-win');assert.equal(stamp.children[1].className,'segment-loss');
  saved[0].settled_at=null;render();assert.equal(stamp.textContent,'Awaiting settlement');assert.equal(stamp.children.length,1);
  saved.length=0;render();assert.equal(stamp.textContent,'No wager');
});

test('Hour saved predictions use compact direction tags with full details for every duration',()=>{
  const element=()=>({children:[],attrs:{},setAttribute(name,value){this.attrs[name]=value;},
    append(...kids){this.children.push(...kids);},
    replaceChildren(...children){this.children=children;},
    get textContent(){return this.children.map(child=>typeof child==='string'?child:child.textContent||'').join('');},
    set textContent(value){this.children=[value];}});
  const markets=[60,15,30,5].map(minutes=>({id:`${minutes}-0`,minutes,start:'17:00',end:'17:05',startsAt:Date.UTC(2026,10,14,17)}));
  const containers=new Map(markets.map(m=>[m.id,element()]));
  const saved=[{coin:'BTC',side:'up',cost_cents:10000,cents:74,settled_at:null},
    {coin:'BTC',side:'down',cost_cents:2550,cents:26,settled_at:1,outcome:'up',payout_cents:0}];
  const start=source.indexOf('function renderSegmentPredictions()'),end=source.indexOf('  /** Render markets',start);
  const context={markets,marketElements:new Map(markets.map(m=>[m.id,{predictions:containers.get(m.id),card:{querySelector:()=>null}}])),
    segmentPredictions:()=>saved,document:{createElement:element},money:value=>value.toFixed(2)+' credits',
    shares:value=>new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(value)};
  vm.createContext(context);vm.runInContext(source.slice(start,end)+';renderSegmentPredictions();',context);
  for(const container of containers.values()){
    assert.equal(container.hidden,false);
    assert.deepEqual(container.children.map(tag=>tag.textContent),['↑ 100 @ 74%','↓ 25.5 @ 26% Lost']);
    const [up,down]=container.children;
    assert.match(up.className,/\bup\b/);assert.match(down.className,/\bdown\b/);
    assert.doesNotMatch(up.className,/\b(won|lost)\b/);assert.match(down.className,/\blost\b/);
    assert.equal(down.children[1]?.className,'prediction-result lost');
    assert.match(up.title,/100\.00 credits at 74% · Pending/);
    assert.match(up.title,/BTC · 2026-11-14 · 17:00 – 17:05 UTC/);
    assert.match(down.title,/Lost[\s\S]*Return: 0\.00 credits/);
    for(const tag of container.children){assert.equal(tag.tabIndex,0);assert.equal(tag.attrs['aria-label'],tag.title);}
  }
  saved.length=0;vm.runInContext('renderSegmentPredictions()',context);
  for(const container of containers.values()){assert.equal(container.hidden,true);assert.equal(container.children.length,0);}
});

test('NO CREDITS banner follows the signed-in balance and hides on read-only intervals',()=>{
  const banner={hidden:true},account={ready:true,user:{id:1}};
  let credits=0;
  const context={account,market:{status:'open'},balance:()=>credits,budgetAvailable:()=>credits,$:()=>banner};
  const start=source.indexOf('function renderCreditState()'),end=source.indexOf('  /** Render execution state',start);
  vm.createContext(context);vm.runInContext(source.slice(start,end),context);
  const render=()=>vm.runInContext('renderCreditState()',context);
  assert.equal(render(),true);assert.equal(banner.hidden,false);
  credits=1000;assert.equal(render(),false);assert.equal(banner.hidden,true);
  credits=0;account.ready=false;assert.equal(render(),false);
  account.ready=true;account.user=null;assert.equal(render(),false);
  account.user={id:1};context.market.status='settled';assert.equal(render(),false);
  context.market.status='queued';assert.equal(render(),false);
});

test('prediction interval clock follows every supported play duration',()=>{
 const start=source.indexOf('  function renderIntervalClock()');
 const end=source.indexOf('  /** Render interval details',start);
 const shared=require('../../src/frontend/market-model.js');
 const liveStart=source.indexOf('  /** Wall time for live ticket odds');
 const liveEnd=source.indexOf('  /** Render execution state',liveStart);
 const clock={dataset:{},style:{setProperty(key,value){this[key]=value;}},querySelector:()=>({textContent:''}),setAttribute(key,value){this[key]=value;}},number={};
 const now=Date.UTC(2026,11,12,20,42,0);
 shared.feedMode='demo';shared.now=now;
 const context={market:{minutes:15,startsAt:now-120000,endsAt:now+180000},window:{PredictModel:shared},$:id=>id==='ticket-interval-clock'?clock:number};
 vm.runInNewContext(source.slice(liveStart,liveEnd)+source.slice(start,end)+';this.renderIntervalClock=renderIntervalClock;',context);
 for(const minutes of [5,15,30,60,240,720,1440]){
  context.market.minutes=minutes;context.renderIntervalClock();
  assert.equal(clock.dataset.duration,String(minutes));
  assert.equal(clock['aria-label'],`${shared.durationPhrase(minutes)} interval`);
  assert.equal(number.textContent,shared.durationValueLabel(minutes));
 }
 assert.equal(clock.style['--timer-progress'],'0.4000');
 assert.equal(clock.style['--timer-degrees'],'144.00deg');
 assert.equal(clock.dataset.timerStatus,'open');
});

test('open prediction pane refreshes live odds on ticket quote ticks',()=>{
  const start=source.indexOf('  /** Keep an open prediction pane');
  const end=source.indexOf('  /** Render live pricing',start);
  const painted=[];
  const dialog={open:true};
  const context={
    submitting:false,
    renderIntervalClock(){painted.push('clock');},
    renderExecutionState(){painted.push('exec');},
    $:id=>id==='prediction-dialog'?dialog:null,
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start,end)+';this.refreshOpenTicket=refreshOpenTicket;',context);
  context.refreshOpenTicket();
  assert.deepEqual(painted,['clock','exec']);
  painted.length=0;dialog.open=false;context.refreshOpenTicket();
  assert.deepEqual(painted,[]);
  dialog.open=true;context.submitting=true;context.refreshOpenTicket();
  assert.deepEqual(painted,[]);
});

test('last 10 chips open a details tooltip above the chip',()=>{
  const start=source.indexOf('function lastTenDetails(');
  const end=source.indexOf('  /** Render account from',start);
  const nodes=new Map();
  const make=tag=>{
    const el={tag,className:'',hidden:false,dataset:{},style:{},children:[],listeners:{},offsetWidth:240,offsetHeight:180,tabIndex:0,
      setAttribute(key,value){this[key]=value;},
      append(...kids){this.children.push(...kids);this.childNodes=this.children;},
      replaceChildren(...kids){this.children=kids;this.childNodes=kids;},
      addEventListener(type,fn){this.listeners[type]=fn;},
      getBoundingClientRect(){return {left:20,top:200,right:120,bottom:240,width:100,height:40};},
      get textContent(){return this.children.map(child=>typeof child==='string'?child:child.textContent||'').join('');},
      set textContent(value){this.children=[String(value)];this.childNodes=this.children;}
    };
    el.childNodes=el.children;
    return el;
  };
  const strip=make('div'),list=make('ol'),dots=make('ol'),body=make('body');
  nodes.set('prediction-trend',strip);nodes.set('prediction-trend-list',list);nodes.set('prediction-history-dots',dots);
  const document={getElementById:id=>nodes.get(id)||body.children.find(child=>child.id===id)||null,createElement:make,body};
  const prediction={mode:'contest',id:'p1',coin:'BTC',market_id:'15-1',side:'up',outcome:'up',settled_at:200,starts_at:100,ends_at:190,created_at:120,cost_cents:2500,payout_cents:5000,cents:50,strike:100,close_price:110};
  const context={
    document,window:{innerWidth:1200,innerHeight:800,PredictModel:require('../../src/frontend/market-model.js'),PredictSegmentCard:{priceMovement:()=>({direction:'up',percent:10})}},
    account:{user:{id:1},predictions:[prediction]},
    $:id=>nodes.get(id),
    money:value=>`$C ${Number(value).toFixed(2)}`,
    price:value=>`$${value}`,
    moveText:()=>'↑ +10%',
    currency:{format:value=>Number(value).toFixed(2)},
    chipIdentity:()=>make('span'),
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start,end)+';renderPredictionTrend();',context);
  const chip=list.children[0];
  assert.equal(chip.className,'hud-trend-item win');
  assert.match(chip['aria-label'],/Date: 1970-01-01 UTC/);
  assert.match(chip['aria-label'],/Stake: \$C 25\.00/);
  assert.match(chip['aria-label'],/Share price: 50%/);
  chip.listeners.mouseenter();
  const tip=body.children.find(child=>child.id==='hud-trend-tooltip');
  assert.equal(tip.hidden,false);
  assert.equal(tip.style.top,'12px');
  assert.match(tip.textContent,/Date1970-01-01 UTC/);
  assert.match(tip.textContent,/Stake\$C 25\.00/);
  assert.match(tip.textContent,/Returned\$C 50\.00/);
  chip.listeners.mouseleave();
  assert.equal(tip.hidden,true);
  assert.equal(dots.children.length,1);
  assert.equal(dots.children[0].children[0].className,'hud-history-dot win');
});
