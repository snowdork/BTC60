const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

function detailHarness({predictions=[],user={id:1},scriptSource=null}={}){
 const now=Date.UTC(2026,10,2,17,25,30),hour=Math.floor(now/3600000)*3600000;
 const base=require('../../src/frontend/market-model.js');
 const model={...base,coin:{symbol:'BTC',name:'Bitcoin',feed:'coinbase'},feedMode:'live',displayHour:hour,now,
  spot:101,spotStatus:'ready',feedConnection:'connected',priceUpdatedAt:now,quoteReady:true,volatility:.001,
  candles:Array.from({length:87},(_,i)=>[(hour/1000)-3660+i*60,98,103,100,100,1])};
 model.markets=base.adjacentMarkets(15,now,now,model.candles);
 const elements=new Map(),events=new Map(),dispatched=[];let writes=0,selectors=0;
 const tracked=values=>new Proxy(values,{set(target,key,value){writes++;target[key]=value;return true;}});
 const node=()=>{
 const element={dataset:tracked({}),style:tracked({setProperty(key,value){this[key]=value;}}),listeners:{},attrs:{},children:[],get ownerDocument(){return document;},
  /** Keep textContent aligned with nested label/result spans used by settled tags. */
  syncText(){values.textContent=this.children.map(child=>typeof child==='string'?child:child.textContent||'').join('');},
  replaceChildren(...children){this.children=children;this.syncText();},
  append(...kids){this.children.push(...kids);this.syncText();},
  addEventListener(name,fn){this.listeners[name]=fn;},getAttribute(k){return this.attrs[k]??null;},setAttribute(k,v){writes++;this.attrs[k]=String(v);if(k==='src')this.src=v;},
  getBoundingClientRect(){return {left:0,top:0,width:1000,height:130,right:1000,bottom:130};}};
 const values={hidden:false,textContent:'',disabled:false,className:'',alt:'',src:'',innerHTML:''};
 for(const key of Object.keys(values))Object.defineProperty(element,key,{get:()=>values[key],set(value){writes++;values[key]=value;if(key==='textContent')this.children=[value];}});
 return element;
 };
 const cards=Array.from({length:1},()=>{
  const nodes=new Map(),card=node();
  card.querySelector=selector=>{selectors++;if(!nodes.has(selector))nodes.set(selector,node());return nodes.get(selector);};return card;
 });
 const get=id=>{if(!elements.has(id))elements.set(id,node());return elements.get(id);};
 const durations=[5,15,30,60,240,720,1440].map(minutes=>{const button=node();button.dataset.detailDuration=String(minutes);if(minutes>=240)button.dataset.longPlay='true';return button;});
 get('detail-cards').querySelectorAll=()=>cards;
 let wallTime=null;
 class FakeDate extends Date{static now(){return wallTime??model.now;}}
 const account={user,predictions};
 const window={PredictMinuteTrend:require('../../src/frontend/minute-trend.js'),PredictSegmentCard:require('../../src/frontend/segment-card.js'),PredictModel:model,Predict60Account:account,PredictCoins:{formatPrice:v=>'$'+v.toFixed(2)},
  addEventListener(name,fn){events.set(name,fn);},dispatchEvent(event){dispatched.push(event);events.get(event.type)?.(event);}};
 const document={getElementById:id=>{selectors++;return get(id);},querySelectorAll:()=>durations,createElement:node};
 vm.runInNewContext(scriptSource||fs.readFileSync(require('node:path').join(__dirname,'../../src/frontend/market-detail.js'),'utf8'),
  {window,document,Date:FakeDate,AbortController,setTimeout,clearTimeout,Event:class{constructor(type){this.type=type;}},CustomEvent:class{constructor(type,args){this.type=type;Object.assign(this,args);}}});
 return {model,account,get,cards,events,dispatched,durations,stats:()=>({writes,selectors}),setWallTime(value){wallTime=value;},click:id=>get(id).listeners.click(),field:(index,name)=>cards[index].querySelector(`[data-detail-${name}]`)};
}

test('single play aligns chart, coin and red timer to the selected interval',()=>{
 const h=detailHarness();
 assert.equal(h.get('hour-overview').hidden,true);
 assert.equal(h.get('detail-title').textContent,'Bitcoin price chart');
 assert.equal(h.get('market-detail').dataset.state,'live');
 assert.equal(h.get('play-now-label').textContent,'');
 assert.equal(h.get('play-now-label').hidden,true);
 assert.equal(h.get('play-now-label').className,'');
 assert.equal(h.get('play-start-price').hidden,false);
 assert.equal(h.get('play-now-text').textContent,'Now');
 assert.equal(h.get('play-now-value').textContent,'$101.00');
 assert.equal((h.get('detail-cards').innerHTML.match(/data-detail-index=/g)||[]).length,1);
 assert.equal(h.field(0,'coin-name').textContent,'BTC');
 assert.equal(h.field(0,'coin-name').hidden,!!h.model.coin.icon);
 assert.match(h.get('play-line').attrs.d,/^M/);
 assert.equal(h.get('play-timeframe').textContent,'17:15 – 17:30 UTC');
 assert.equal(h.get('play-countdown').textContent,'Ends in 4m 30s');
 assert.equal(h.get('play-cursor').hidden,false);
 assert.equal(h.get('play-cursor').style.left,'70%');
 h.get('market-detail').listeners.click({target:{closest:()=>({dataset:{detailPredict:'0'}})}});
 assert.equal(h.dispatched.at(-1).detail.id,'15-1');
});

test('identical live updates avoid DOM mutations and repeated field lookups',()=>{
 const h=detailHarness();
 h.events.get('btc-chances-update')();
 const before=h.stats();
 h.events.get('btc-chances-update')();
 assert.deepEqual(h.stats(),before);
 h.model.spot=102;h.events.get('btc-chances-update')();
 assert.equal(h.field(0,'price').textContent,'$102.00');
 assert(h.stats().writes>before.writes);
});

test('saved history is indexed once between account updates and refreshes in-place account changes',()=>{
 let scanned=0;
 const predictions=Array.from({length:1000},(_,i)=>({id:String(i),mode:'contest',get coin(){scanned++;return 'ETH';},market_id:'15-0',starts_at:0,ends_at:900}));
 const h=detailHarness({predictions});
 assert.equal(scanned,1000);
 h.events.get('btc-chances-update')();
 assert.equal(scanned,1000);
 const start=Date.UTC(2026,10,2,17,15)/1000;
 predictions.push({id:'new',mode:'contest',coin:'BTC',market_id:'15-1',starts_at:start,ends_at:start+900,side:'up',cost_cents:1000,cents:60,settled_at:null});
 h.events.get('account-update')();
 assert.equal(h.field(0,'predictions').children[0].textContent,'↑ Up · $C 10.00 @ 60%');
 assert.equal(scanned,2000);
});

test('interval chart reconnects observed prices when returning to a play',()=>{
 const h=detailHarness();
 h.model.secondPoints=[{t:h.model.now-5000,price:101},{t:h.model.now-4000,price:102},{t:h.model.now,price:101}];
 h.events.get('btc-chances-update')();
 assert.equal((h.get('play-line').attrs.d.match(/M/g)||[]).length,1);
 h.click('show-overview');h.click('show-detail');
 assert.equal((h.get('play-line').attrs.d.match(/M/g)||[]).length,1);
 assert.equal(h.model.secondPoints.length,3);
});

test('segment odds follow estimates and stay clickable while disconnect blocks ticket submit',()=>{
 const h=detailHarness();
 h.model.estimateChances=()=>({up:61,down:39});h.events.get('btc-chances-update')();
 assert.equal(h.field(0,'up-chance').textContent,'61');
 assert.equal(h.field(0,'down-chance').textContent,'39');
 assert.equal(h.field(0,'chances').hidden,false);
 h.model.estimateChances=()=>({up:34,down:66});h.events.get('btc-chances-update')();
 assert.equal(h.field(0,'up-chance').textContent,'34');
 assert.equal(h.field(0,'down-chance').textContent,'66');
 h.model.feedConnection='disconnected';h.events.get('btc-chances-update')();
 assert.equal(h.field(0,'chances').hidden,false,'odds stay on-screen so fans can still read the interval');
 assert.equal(h.field(0,'up-chance').disabled,false,'ticket still opens so the dialog can explain the block');
 assert.equal(h.field(0,'down-chance').disabled,false);
 assert.equal(h.field(0,'action').disabled,false);
 assert.match(h.field(0,'action').attrs.title||'',/Price feed disconnected|Waiting for live price/);
});

test('single-click interval selections keep the chosen view; Hour clears selection until the user chooses again',()=>{
 const h=detailHarness();
 h.click('show-overview');
 assert.equal(h.get('hour-overview').hidden,false);
 assert(h.durations.every(button=>button.attrs['aria-pressed']==='false'));
 assert.equal(h.get('hour-overview').dataset.duration,'60');
 h.durations[2].listeners.click();
 assert.equal(h.get('hour-overview').hidden,false,'a duration choice must keep Hour active');
 assert.equal(h.durations[2].attrs['aria-pressed'],'true');
 const startsAt=h.model.displayHour+5*60000;
 h.events.get('market-interval-select')({detail:{minutes:5,startsAt}});
 assert.equal(h.get('hour-overview').hidden,false,'a segment selection must keep Hour active');
 assert.equal(h.durations[0].attrs['aria-pressed'],'true');
 h.click('show-detail');
 assert.equal(h.get('hour-overview').hidden,true);
 assert.equal(h.get('play-timeframe').textContent,'17:05 – 17:10 UTC');
 h.click('show-overview');
 assert(h.durations.every(button=>button.attrs['aria-pressed']==='false'));
 h.click('show-detail');
 assert.equal(h.get('play-timeframe').textContent,'17:25 – 17:30 UTC','clearing a selection returns Interval to the current play');
});

test('long plays force Interval view and lock the Hour switch',()=>{
 const h=detailHarness();
 h.click('show-overview');
 assert.equal(h.get('hour-overview').hidden,false);
 h.durations.find(button=>button.dataset.detailDuration==='240').listeners.click();
 assert.equal(h.get('market-detail').hidden,false);
 assert.equal(h.get('hour-overview').hidden,true);
 assert.equal(h.get('show-overview').disabled,true);
 assert.equal(h.get('show-overview').attrs['aria-disabled'],'true');
 assert.equal(h.get('play-interval-minutes').textContent,'4');
 assert.equal(h.get('play-interval-clock').attrs['aria-label'],'4-hour interval');
 assert.equal(h.get('market-detail').dataset.duration,'240');
 assert.equal(h.field(0,'action').disabled,false,'open long plays stay orderable off the Hour grid');
 assert.equal(h.dispatched.some(event=>event.type==='detail-market-active'&&event.detail?.market?.minutes===240),true);
});

test('double-clicking a card moves between Hour and its exact interval',()=>{
 const h=detailHarness();
 h.click('show-overview');
 const target={closest:selector=>selector==='[data-market]'?{dataset:{market:'15-0'}}:null};
 h.get('market-grid').listeners.dblclick({target});
 assert.equal(h.get('hour-overview').hidden,true);
 assert.equal(h.get('show-detail').attrs['aria-pressed'],'true');
 assert.equal(h.get('play-timeframe').textContent,'17:00 – 17:15 UTC');
 h.get('market-detail').listeners.dblclick({target:{closest:selector=>selector==='[data-detail-index]'?{dataset:{detailIndex:'0'}}:null}});
 assert.equal(h.get('hour-overview').hidden,false);
 assert.equal(h.get('show-overview').attrs['aria-pressed'],'true');
 assert(h.durations.every(button=>button.attrs['aria-pressed']==='false'));
});

test('double-click shortcuts ignore card action buttons and non-card areas',()=>{
 const h=detailHarness();
 const action={target:{closest:()=>({})}};
 h.get('market-detail').listeners.dblclick(action);
 assert.equal(h.get('hour-overview').hidden,true);
 h.get('market-detail').listeners.dblclick({target:{closest:()=>null}});
 assert.equal(h.get('hour-overview').hidden,true);
 h.click('show-overview');
 h.get('market-grid').listeners.dblclick(action);
 assert.equal(h.get('hour-overview').hidden,false);
 h.get('market-grid').listeners.dblclick({target:{closest:()=>null}});
 assert.equal(h.get('hour-overview').hidden,false);
});

test('double-clicking a browsed past interval requests its containing UTC hour',()=>{
 const h=detailHarness();
 h.click('play-previous');h.click('play-previous');
 h.get('market-detail').listeners.dblclick({target:{closest:selector=>selector==='[data-detail-index]'?{dataset:{detailIndex:'0'}}:null}});
 assert.equal(h.get('hour-overview').hidden,false);
 const navigation=h.dispatched.find(event=>event.type==='market-hour-select');
 assert.equal(navigation.detail.hour,h.model.displayHour-3600000);
});

test('minute summary arrows follow the selected interval and wait for completed, valid candles',()=>{
 const h=detailHarness(),start=h.model.displayHour+15*60000;
 const markers=()=>h.get('play-minute-heatmap').children;
 assert.equal(markers().length,15);
 assert.equal(markers().filter(marker=>marker.className==='minute-arrow up').length,10);
 assert.equal(markers()[10].className,'minute-arrow current');
 h.model.candles=h.model.candles.filter(c=>c[0]*1000!==start+5*60000).map(c=>{
  if(c[0]*1000===start+60000)return [...c.slice(0,4),99,1];
  if(c[0]*1000===start+3*60000)return [c[0],c[1],c[2],0,c[4],1];
  return c;
 });
 h.events.get('btc-market-update')();
 assert.equal(markers()[1].className,'minute-arrow down');
 assert.equal(markers()[3].className,'minute-arrow');
 assert.equal(markers()[5].className,'minute-arrow');
 assert.equal(markers()[12].className,'minute-arrow');
 const previous=markers();h.events.get('btc-chances-update')();
 assert.equal(markers(),previous,'price ticks preserve the summary');
 h.model.now+=60000;h.model.priceUpdatedAt=h.model.now;h.events.get('btc-market-update')();
 assert.equal(markers()[10].className,'minute-arrow up');
 assert.equal(markers()[11].className,'minute-arrow current');
 for(const button of h.durations.filter(button=>Number(button.dataset.detailDuration)<=60)){
  button.listeners.click();
  assert.equal(h.get('play-interval-clock').attrs['data-duration'],button.dataset.detailDuration);
  assert.equal(h.get('play-interval-clock').attrs['aria-label'],`${button.dataset.detailDuration}-minute interval`);
  assert.equal(h.get('play-interval-minutes').textContent,button.dataset.detailDuration);
  assert.equal(markers().length,Number(button.dataset.detailDuration));
  assert.equal(parseFloat(markers().at(-1).style.left),(markers().length-.5)/markers().length*100);
 }
 h.click('play-next');
 assert(markers().every(marker=>marker.className==='minute-arrow'),'upcoming intervals clear previous trend colors');
 assert(markers().every(marker=>marker.title.includes('Upcoming')));
});

test('the selected segment separates colored odds from the actual percentage move since its start',()=>{
 const h=detailHarness();
 h.model.estimateChances=()=>({up:61,down:39});h.events.get('btc-chances-update')();
 assert.equal(h.field(0,'up-chance').textContent,'61');
 assert.equal(h.field(0,'down-chance').textContent,'39');
 assert.equal(h.field(0,'movement').textContent,'↑ Up +1.00%');
 assert.equal(h.field(0,'movement').dataset.direction,'up');
 h.model.spot=99;h.events.get('btc-chances-update')();
 assert.equal(h.field(0,'movement').textContent,'↓ Down −1.00%');
 assert.equal(h.field(0,'movement').dataset.direction,'down');
 h.model.feedConnection='disconnected';h.events.get('btc-chances-update')();
 assert.equal(h.field(0,'movement').hidden,true);
 h.click('play-previous');
 assert.equal(h.field(0,'movement').textContent,'+0.00%','completed plays use their closing price');
 assert.equal(h.field(0,'movement').hidden,false,'completed results show one percentage beside the winning direction');
 assert.equal(h.field(0,'summary').textContent,'↑ Up wins');
 h.click('play-next');h.click('play-next');
 assert.equal(h.field(0,'movement').hidden,true,'future plays have no price movement yet');
});

test('saved execution tags match the coin and exact interval, retain their percentage, and survive navigation',()=>{
 const h=detailHarness(),start=Date.UTC(2026,10,2,17,15)/1000;
 const prediction={id:'saved-up',mode:'contest',coin:'BTC',market_id:'15-1',starts_at:start,ends_at:start+900,side:'up',cost_cents:1250,cents:63,settled_at:null};
 assert.equal(h.field(0,'predictions').hidden,true);
 h.account.predictions=[prediction,{...prediction,id:'other-hour',starts_at:start-3600,ends_at:start-2700},
  {...prediction,id:'other-coin',coin:'ETH'},{...prediction,id:'other-duration',market_id:'5-3',ends_at:start+300},
  {...prediction,id:'saved-down',side:'down',cost_cents:850,cents:27}];
 h.events.get('account-update')();
 const labels=()=>h.field(0,'predictions').children.map(tag=>tag.textContent);
 assert.deepEqual(labels(),['↑ Up · $C 12.50 @ 63%','↓ Down · $C 8.50 @ 27%']);
 assert.equal(h.field(0,'predictions').hidden,false);
 h.model.estimateChances=()=>({up:71,down:29});h.events.get('btc-chances-update')();
 assert.deepEqual(labels(),['↑ Up · $C 12.50 @ 63%','↓ Down · $C 8.50 @ 27%']);
 h.click('play-previous');assert.equal(h.field(0,'predictions').hidden,true);
 h.click('play-next');assert.equal(h.field(0,'predictions').hidden,false);
 assert.equal(labels()[0],'↑ Up · $C 12.50 @ 63%');
 h.account.user=null;h.events.get('account-update')();
 assert.equal(h.field(0,'predictions').hidden,true);
});

test('initial account data restores prediction tags after a reload',()=>{
 const start=Date.UTC(2026,10,2,17,15)/1000;
 const prediction={id:'restored',mode:'contest',coin:'BTC',market_id:'15-1',starts_at:start,ends_at:start+900,side:'down',cost_cents:100000,cents:42,settled_at:null};
 const h=detailHarness({predictions:[prediction]});
 assert.equal(h.field(0,'predictions').children[0].textContent,'↓ Down · $C 1,000.00 @ 42%');
 prediction.settled_at=start+901;prediction.outcome='down';h.events.get('account-update')();
 assert.equal(h.field(0,'predictions').children[0].textContent,'↓ Down · $C 1,000.00 @ 42% · Won');
});

test('the graph never retracts when quotes arrive between timer ticks or the connection briefly reconnects',()=>{
 const h=detailHarness(),baseTime=h.model.now;
 let previousX=Number(h.get('play-tip').attrs.cx);
 for(const elapsed of [250,1000,1250,2000]){
  h.setWallTime(baseTime+elapsed);
  if(elapsed%1000){h.model.priceUpdatedAt=baseTime+elapsed;h.model.spot+=.1;}
  else h.model.now=baseTime+elapsed;
  h.events.get('btc-chances-update')();
  const tip=Number(h.get('play-tip').attrs.cx),cursor=parseFloat(h.get('play-cursor').style.left)*10;
  assert(tip>=previousX,'the endpoint must move forward across quote and timer updates');
  assert(Math.abs(tip-cursor)<1e-9,'live endpoint and timer must use the same time');
  previousX=tip;
 }
 h.model.feedConnection='disconnected';h.events.get('btc-chances-update')();
 assert.equal(Number(h.get('play-tip').attrs.cx),previousX,'a transport reconnect must retain the fresh provisional endpoint');
 assert.equal(h.field(0,'action').disabled,false,'ticket stays openable; submit remains readiness-gated in the dialog');
});

test('arrows move one duration and live restores automatic following',()=>{
 const h=detailHarness();
 h.click('play-previous');
 assert.match(h.get('detail-cards').innerHTML,/17:00 – 17:15 UTC/);
 assert.equal(h.get('market-detail').dataset.state,'completed');
 assert.equal(h.field(0,'action').hidden,false);
 assert.equal(h.field(0,'action').disabled,false);
 assert.equal(h.get('play-cursor').hidden,true);
 h.click('play-next');h.click('play-next');
 assert.match(h.get('detail-cards').innerHTML,/17:30 – 17:45 UTC/);
 assert.equal(h.get('play-next').disabled,true);
 assert.equal(h.get('market-detail').dataset.state,'upcoming');
 assert.equal(h.field(0,'action').hidden,false);
 assert.equal(h.field(0,'action').disabled,false);
 h.click('play-live');
 assert.match(h.get('detail-cards').innerHTML,/17:15 – 17:30 UTC/);
 assert.equal(h.field(0,'action').disabled,false);
 assert.equal(h.get('market-detail').dataset.state,'live');
 h.model.now=h.model.displayHour+3601000;h.model.priceUpdatedAt=h.model.now;
 h.events.get('btc-market-update')();
 assert.match(h.get('detail-cards').innerHTML,/18:00 – 18:15 UTC/);
});

test('completed arrows appear only with confirmed closes and follow corrected results',()=>{
 const h=detailHarness(),closingTime=h.model.displayHour/1000+14*60;
 const closing=h.model.candles.find(c=>c[0]===closingTime);
 h.model.candles=h.model.candles.filter(c=>c!==closing);
 h.click('play-previous');
 assert.equal(h.get('market-detail').dataset.state,'pending');
 assert.equal(h.get('play-now-label').textContent,'PENDING');
 assert.equal(h.get('play-now-label').className,'badge neutral');
 assert(!h.get('detail-cards').innerHTML.includes('play-settlement-arrow'));
 h.model.candles.push(closing);h.events.get('btc-market-update')();
 assert.match(h.get('detail-cards').innerHTML,/play-settlement-arrow up/);
 assert.equal(h.get('play-now-label').textContent,'COMPLETED');
 assert.equal(h.get('play-now-label').className,'badge amber completed-label');
 assert.equal(h.get('play-countdown').textContent,'');
 assert.equal(h.get('play-countdown').hidden,true);
 assert.match(h.get('play-timeframe').textContent,/UTC$/);
 closing[4]=99;h.events.get('btc-market-update')();
 assert.match(h.get('detail-cards').innerHTML,/play-settlement-arrow down/);
 assert.equal(h.get('play-now-label').textContent,'COMPLETED');
 assert.equal(h.get('play-now-label').className,'badge amber completed-label');
 assert.equal(h.get('play-countdown').hidden,true);
 assert.equal(h.field(0,'movement').hidden,false);
 assert.equal(h.field(0,'movement').textContent,'−1.00%');
 assert.equal(h.field(0,'summary').textContent,'↓ Down wins');
 assert.equal(((h.field(0,'movement').textContent+h.field(0,'summary').textContent).match(/%/g)||[]).length,1);
});

test('settled prediction prices override chart candles so Won/Lost cannot disagree with the card',()=>{
 const start=Date.UTC(2026,10,2,17,0)/1000;
 const h=detailHarness({predictions:[{id:'lost-down',mode:'contest',coin:'BTC',market_id:'15-0',starts_at:start,ends_at:start+900,side:'down',cost_cents:14339122,cents:53,strike:100,close_price:101,outcome:'up',settled_at:start+901,payout_cents:0}]});
 const closing=h.model.candles.find(c=>c[0]===h.model.displayHour/1000+14*60);
 closing[4]=99;
 h.click('play-previous');
 assert.equal(h.field(0,'summary').textContent,'↑ Up wins');
 assert.equal(h.field(0,'strike').textContent,'$100.00');
 assert.equal(h.field(0,'price').textContent,'$101.00');
 assert.match(h.get('detail-cards').innerHTML,/play-settlement-arrow up/);
 assert.match(h.field(0,'predictions').children[0].textContent,/↓ Down · \$C 143,391\.22 @ 53% · Lost/);
 assert.equal(h.get('play-close-label').dataset.direction,'up');
 assert.equal(h.get('play-close-label').dataset.placement,'above');
 assert.equal(h.get('play-start-label').dataset.placement,'below');
});

test('settled Down win stays consistent when chart candles alone would imply Up',()=>{
 const start=Date.UTC(2026,10,2,17,0)/1000;
 const h=detailHarness({predictions:[{id:'won-down',mode:'contest',coin:'BTC',market_id:'15-0',starts_at:start,ends_at:start+900,side:'down',cost_cents:10000,cents:53,strike:100,close_price:99,outcome:'down',settled_at:start+901,payout_cents:18868}]});
 h.click('play-previous');
 assert.equal(h.field(0,'summary').textContent,'↓ Down wins');
 assert.equal(h.field(0,'strike').textContent,'$100.00');
 assert.equal(h.field(0,'price').textContent,'$99.00');
 assert.match(h.get('detail-cards').innerHTML,/play-settlement-arrow down/);
 assert.match(h.field(0,'predictions').children[0].textContent,/↓ Down · \$C 100\.00 @ 53% · Won/);
 assert.equal(h.get('play-start-guide').attrs.visibility,'visible');
 assert.equal(h.get('play-close-guide').attrs.visibility,'visible');
 assert.equal(h.get('play-close-guide').attrs['data-direction'],'down');
 assert.equal(h.get('play-start-label').hidden,false);
 assert.equal(h.get('play-close-label').hidden,false);
 assert.match(h.get('play-start-label').textContent,/Start \$100\.00/);
 assert.match(h.get('play-close-label').textContent,/Close \$99\.00/);
 assert.equal(h.get('play-close-label').dataset.direction,'down');
 assert.equal(h.get('play-close-label').dataset.placement,'below');
 assert.equal(h.get('play-start-label').dataset.placement,'above');
});

test('hovering the play chart shows the price at that time',()=>{
 const h=detailHarness();
 h.click('play-previous');
 assert.equal(h.get('play-chart-tooltip').hidden,true);
 h.get('play-chart').listeners.pointermove({clientX:500,clientY:40});
 assert.equal(h.get('play-chart-tooltip').hidden,false);
 assert.match(h.get('play-chart-tooltip').textContent,/UTC · \$/);
 assert.equal(h.get('play-hover-x').attrs.visibility,'visible');
 assert.equal(h.get('play-hover-tip').attrs.visibility,'visible');
 h.get('play-chart').listeners.pointerleave();
 assert.equal(h.get('play-chart-tooltip').hidden,true);
 assert.equal(h.get('play-hover-x').attrs.visibility,'hidden');
});

test('missing interval history loads on navigation and late responses cannot replace the selected graph',async()=>{
 const h=detailHarness(),requests=[];
 h.model.candles=[];
 h.model.loadMinuteHistory=(start,end,{signal})=>new Promise(resolve=>requests.push({start,end,signal,resolve}));
 h.click('play-previous');
 assert.equal(requests.length,1);
 assert.match(h.get('play-chart-empty').textContent,/Loading selected interval/);
 h.click('play-previous');
 assert.equal(requests.length,2);
 assert.equal(requests[0].signal.aborted,true);
 const rows=request=>Array.from({length:(request.end-request.start)/60000},(_,i)=>[request.start/1000+i*60,98,103,100,101,1]);
 requests[0].resolve(rows(requests[0]));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.get('play-line').attrs.d,'');
 requests[1].resolve(rows(requests[1]));
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(h.get('play-line').attrs.d,/^M/);
 assert.equal(h.get('play-chart-empty').hidden,true);
 assert.equal(h.get('market-detail').dataset.state,'completed');
 assert.equal(h.get('play-timeframe').textContent,'16:45 – 17:00 UTC');
 h.click('play-next');
 await new Promise(resolve=>setImmediate(resolve));
 // A cancelled earlier request is fetched again rather than reused for a different interval.
 assert.equal(requests.length,3);
 requests[2].resolve(rows(requests[2]));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.get('play-timeframe').textContent,'17:00 – 17:15 UTC');
 assert.match(h.get('play-line').attrs.d,/^M/);
});

test('short Interval selections load a 5s/10s trade trail; long plays stay on minutes',async()=>{
 const h=detailHarness(),tickLoads=[];
 h.model.loadTradeTicks=(start,end,{signal,stepMs})=>new Promise(resolve=>tickLoads.push({start,end,signal,stepMs,resolve}));
 h.events.get('btc-chances-update')();
 assert.equal(tickLoads.length,1,'15-minute Interval requests a fine trail');
 assert.equal(tickLoads[0].stepMs,5000);
 assert.equal(tickLoads[0].start,h.model.displayHour+15*60000);
 const denser=Array.from({length:20},(_,i)=>({t:tickLoads[0].start+i*5000,price:100+i*.05}));
 tickLoads[0].resolve(denser);
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(h.get('play-line').attrs.d,/^M/);
 assert(h.get('play-line').attrs.d.split(/[ML]/).length>10,'trade buckets densify the Interval line');
 h.durations[2].listeners.click();
 await new Promise(resolve=>setImmediate(resolve));
 const thirty=tickLoads.at(-1);
 assert.equal(thirty.stepMs,10000,'30-minute Interval uses 10-second buckets');
 assert.equal(thirty.signal.aborted,false);
 const beforeLong=tickLoads.length;
 h.durations[4].listeners.click();
 await new Promise(resolve=>setImmediate(resolve));
 h.events.get('btc-chances-update')();
 assert.equal(tickLoads.length,beforeLong,'4h Interval-only plays do not fetch trade trails');
 assert.equal(thirty.signal.aborted,true,'leaving a short play cancels its in-flight trail request');
});

test('stale prices keep the ticket openable; cutoff locks Up/Down/Predict',()=>{
 const h=detailHarness();
 h.model.feedConnection='disconnected';h.events.get('btc-chances-update')();
 assert.equal(h.field(0,'price').textContent,'—');
 assert.equal(h.field(0,'action').disabled,false,'disconnect explains itself inside the ticket');
 h.model.feedConnection='connected';h.model.now=h.model.displayHour+1795000;h.model.priceUpdatedAt=h.model.now;
 h.events.get('btc-chances-update')();
 assert.equal(h.field(0,'action').disabled,true);
 assert.equal(h.get('market-detail').dataset.urgency,'locked');
 assert.match(h.get('play-countdown').textContent,/Betting closed/);
});

test('interval HUD shows live distance from the opening benchmark',()=>{
 const h=detailHarness();
 assert.equal(h.get('play-vs-benchmark').hidden,false);
 assert.match(h.get('play-vs-benchmark').textContent,/\+/);
 assert.equal(h.get('play-vs-benchmark').dataset.direction,'up');
 h.model.spot=99;h.model.priceUpdatedAt=h.model.now;h.events.get('btc-chances-update')();
 assert.equal(h.get('play-vs-benchmark').dataset.direction,'down');
 assert.match(h.get('play-vs-benchmark').textContent,/−/);
});

test('closing urgency marks the final 30 seconds before the hard lock',()=>{
 const h=detailHarness();
 h.model.now=h.model.displayHour+1775000;h.model.priceUpdatedAt=h.model.now;
 h.events.get('btc-chances-update')();
 assert.equal(h.get('market-detail').dataset.urgency,'closing');
 assert.equal(h.field(0,'action').disabled,false);
 assert.match(h.field(0,'action').attrs.title||'',/Closing soon/);
});

test('your open bet stamps the Interval HUD and chart edge',()=>{
 const start=Date.UTC(2026,10,2,17,15)/1000;
 const predictions=[{id:'hud-bet',mode:'contest',coin:'BTC',market_id:'15-1',starts_at:start,ends_at:start+900,side:'up',cost_cents:2500,cents:55,settled_at:null}];
 const h=detailHarness({predictions});
 assert.equal(h.get('play-your-bet').hidden,false);
 const [tag]=h.get('play-your-bet').children;
 assert.equal(tag.className,'play-bet-tag up');
 assert.equal(tag.children[0].textContent,'↑ Up · 25.00 @ 55%');
 assert.match(tag.attrs['aria-label'],/Stake: \$C 25\.00/);
 assert.equal(h.get('play-chart-frame').dataset.yourSide,'up');
});

test('each open bet gets its own HUD tag with hover details instead of a Mixed summary',()=>{
 const start=Date.UTC(2026,10,2,17,15)/1000;
 const predictions=[
  {id:'a',mode:'contest',coin:'BTC',market_id:'15-1',starts_at:start,ends_at:start+900,side:'up',cost_cents:2500,cents:50,strike:100,created_at:start+60,settled_at:null},
  {id:'b',mode:'contest',coin:'BTC',market_id:'15-1',starts_at:start,ends_at:start+900,side:'down',cost_cents:1000,cents:40,strike:100,created_at:start+120,settled_at:null}];
 const h=detailHarness({predictions});
 const tags=h.get('play-your-bet').children;
 assert.deepEqual(tags.map(tag=>tag.className),['play-bet-tag up','play-bet-tag down']);
 assert.deepEqual(tags.map(tag=>tag.children[0].textContent),['↑ Up · 25.00 @ 50%','↓ Down · 10.00 @ 40%']);
 assert.doesNotMatch(tags.map(tag=>tag.children[0].textContent).join(' '),/Mixed/);
 const rows=tags[0].children[1].children.map(row=>row.children.map(cell=>cell.textContent));
 assert.deepEqual(rows,[['Prediction','↑ Up'],['Stake','$C 25.00'],['Share price','50% · $C 0.50'],['Shares','50.00'],['Pays if correct','$C 50.00 · +25.00'],['Start price','$100.00'],['Placed','17:16:00 UTC']]);
 assert.equal(h.get('play-chart-frame').dataset.yourSide,'');
});

test('settled predictions keep their own tags with a Won or Lost outline and label',()=>{
 const start=Date.UTC(2026,10,2,17,15)/1000;
 const predictions=[
  {id:'win',mode:'contest',coin:'BTC',market_id:'15-1',starts_at:start,ends_at:start+900,side:'up',cost_cents:2500,cents:50,strike:100,close_price:101,payout_cents:5000,created_at:start+60,settled_at:start+900,outcome:'up'},
  {id:'loss',mode:'contest',coin:'BTC',market_id:'15-1',starts_at:start,ends_at:start+900,side:'down',cost_cents:1000,cents:40,strike:100,close_price:101,payout_cents:0,created_at:start+120,settled_at:start+900,outcome:'up'},
  {id:'down-win',mode:'contest',coin:'BTC',market_id:'15-1',starts_at:start,ends_at:start+900,side:'down',cost_cents:1500,cents:45,strike:100,close_price:99,payout_cents:3334,created_at:start+180,settled_at:start+900,outcome:'down'}];
 const h=detailHarness({predictions});
 const tags=h.get('play-your-bet').children;
 assert.equal(h.get('play-your-bet').hidden,false);
 assert.deepEqual(tags.map(tag=>tag.className),['play-bet-tag up won','play-bet-tag down lost','play-bet-tag down won']);
 assert.deepEqual(tags.map(tag=>tag.children[0].textContent),['↑ Up · 25.00 @ 50% · Won','↓ Down · 10.00 @ 40% · Lost','↓ Down · 15.00 @ 45% · Won']);
 assert.deepEqual(tags.map(tag=>tag.children[0].children.find(child=>child.className?.startsWith('prediction-result'))?.className),[
  'prediction-result won','prediction-result lost','prediction-result won']);
 const rows=tags[1].children[1].children.map(row=>row.children.map(cell=>cell.textContent));
 assert.deepEqual(rows.filter(([key])=>['Result','Close','Returned'].includes(key)),[['Result','Lost'],['Close','$101.00'],['Returned','$C 0.00']]);
 assert.equal(h.get('play-chart-frame').dataset.yourSide,'');
});

test('duration changes return to the current play and coin switches refresh identity',()=>{
 const h=detailHarness();h.click('play-previous');
 h.durations[3].listeners.click();
 assert.match(h.get('detail-cards').innerHTML,/17:00 – 18:00 UTC/);
 assert.equal(h.get('market-detail').dataset.duration,'60');
 h.model.coin={...h.model.coin,symbol:'ETH',name:'Ethereum',icon:'eth.svg'};
 h.events.get('coin-change')();
 assert.equal(h.field(0,'coin').src,'eth.svg');
 assert.equal(h.get('play-coin-icon').src,'eth.svg');
 assert.equal(h.get('play-coin-icon').alt,'Ethereum');
 assert.equal(h.get('play-coin-fallback').hidden,true);
 assert.equal(h.field(0,'coin-name').textContent,'ETH');
});

test('returning to a coin restores the pending Interval play',()=>{
 const start=Date.UTC(2026,10,2,17,25)/1000;
 const predictions=[{id:'bet',mode:'contest',coin:'BTC',market_id:'5-5',starts_at:start,ends_at:start+300,side:'up',cost_cents:2500,cents:55,settled_at:null}];
 const h=detailHarness({predictions});
 h.click('show-overview');
 h.durations[0].listeners.click();
 assert.equal(h.get('hour-overview').hidden,false);
 h.model.coin={...h.model.coin,symbol:'ETH',name:'Ethereum',icon:'eth.svg'};
 h.events.get('coin-change')();
 assert.equal(h.get('hour-overview').hidden,false,'other coins without bets stay on Hour');
 h.model.coin={...h.model.coin,symbol:'BTC',name:'Bitcoin',icon:'btc.svg'};
 h.events.get('coin-change')();
 assert.equal(h.get('hour-overview').hidden,true,'pending BTC bet opens Interval');
 assert.equal(h.get('market-detail').dataset.duration,'5');
 assert.equal(h.get('play-timeframe').textContent,'17:25 – 17:30 UTC');
 assert.match(h.field(0,'predictions').children[0].textContent,/↑ Up · \$C 25.00/);
});

test('play reuses history across price ticks and refreshes replaced candles',()=>{
 const h=detailHarness(),inputs=[];
 const plot=h.model.minutePlot;
 h.model.minutePlot=(candles,...args)=>{inputs.push(candles);return plot(candles,...args);};
 h.events.get('btc-chances-update')();
 const line=h.get('play-line').attrs.d;
 h.events.get('btc-chances-update')();
 assert.equal(inputs[0],inputs[1]);
 assert.equal(h.get('play-line').attrs.d,line);
 h.model.candles=h.model.candles.map(c=>[...c.slice(0,4),c[4]+1,...c.slice(5)]);
 h.events.get('btc-market-update')();
 assert.notEqual(inputs[2],inputs[0]);
 assert.equal(h.field(0,'strike').textContent,'$101.00');
});

test('detail direction shortcuts carry the chosen side and disable at the cutoff',()=>{
 const h=detailHarness();
 for(const side of ['up','down']){
  const button=h.field(0,side+'-chance');
  assert.equal(button.disabled,false);
  h.get('market-detail').listeners.click({target:{closest:()=>({dataset:{detailPredict:'0',predictSide:side},disabled:button.disabled})}});
  assert.equal(h.dispatched.at(-1).detail.side,side);
  assert.equal(h.dispatched.at(-1).detail.id,'15-1');
 }
 h.model.now=h.model.displayHour+1795000;h.model.priceUpdatedAt=h.model.now;
 h.events.get('btc-chances-update')();
 assert.equal(h.field(0,'up-chance').disabled,true);
 assert.equal(h.field(0,'down-chance').disabled,true);
 const count=h.dispatched.length;
 h.get('market-detail').listeners.click({target:{closest:()=>({dataset:{detailPredict:'0',predictSide:'up'},disabled:true})}});
 assert.equal(h.dispatched.length,count);
});
