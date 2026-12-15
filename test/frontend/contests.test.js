const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const hour=1800000000;
function setup({user={}}={}){
 const nodes=new Map(),requests=[],listeners={};
 function node(){return {value:'',textContent:'',hidden:false,children:[],handlers:{},disabled:false,style:{setProperty(key,value){this[key]=value;}},focus(){this.focused=true;},setAttribute(key,value){this[key]=value;},getAttribute(key){return this[key];},querySelector(){return null;},append(...items){this.children.push(...items);if(!this.value&&items[0]?.value)this.value=items[0].value;},replaceChildren(...items){this.children=[];this.value='';this.append(...items);},addEventListener(event,fn){this.handlers[event]=fn;},scrollIntoView(){}};}
 const get=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);};
 const period=(start,id,state='final')=>({id,starts_at:start,ends_at:start+3600,state,participants:1,prizes:[],mine:{rank:1,score_cents:-5000,pending:0},winners:state==='final'?[{name:'<Player>',score_cents:-5000}]:[],leaders:[{rank:1,name:'<Player>',score_cents:-5000,predictions:1,pending:0}]});
 const data={wallet:{remaining_cents:1000000,net_cents:0,historical_points_cents:2500,resets_at:hour-hour%86400+86400,starts_at:hour,day_starts_at:hour-hour%86400,dailyCredits:10000,hourlyCredits:10000,dailyBonusEligible:true,dailyBonusCredits:10000,playedHours:0,hourGranted:false,hourBonusPending:true,hourBonusCredits:10000,reset_pending:false},allTime:{leaders:[{rank:1,name:'Alpha',score_cents:9000,predictions:4},{rank:2,name:'Bravo',score_cents:2500,predictions:1}],mine:{rank:2,score_cents:2500}},daily:{id:99,starts_at:hour-hour%86400,ends_at:hour-hour%86400+86400,state:'open',participants:0,prizes:[],mine:null,winners:[],leaders:[]},previousDaily:{id:98,starts_at:hour-hour%86400-86400,ends_at:hour-hour%86400,state:'final',participants:1,prizes:[],mine:null,winners:[{name:'Champ',score_cents:25000}],leaders:[{rank:1,name:'Champ',score_cents:25000,predictions:2,pending:0}]},dayReset:{starts_at:hour-hour%86400-86400,processed_at:hour-hour%86400+30,finalized:1,participants:1},contests:[period(hour,3,'open'),period(hour-3600,2),period(hour-7200,1)],prizes:[],next_before:hour-7200};
 const account={user};
 const context={document:{hidden:false,getElementById:get,createElement:node,addEventListener(){}},window:{Predict60Account:account,addEventListener(type,fn){(listeners[type]||(listeners[type]=[])).push(fn);},removeEventListener(type,fn){listeners[type]=(listeners[type]||[]).filter(listener=>listener!==fn);}},setInterval(){},Date:class extends Date{static now(){return hour*1000+60000;}},fetch:async url=>{requests.push(url);return {ok:true,json:async()=>data};}};
 vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../../src/frontend/contests.js'),'utf8'),context);
 return {get,data,requests,account,listeners,flush:()=>new Promise(resolve=>setImmediate(resolve))};
}
test('last hour shows signed loss and final winner as text',async()=>{
 const s=setup();await s.flush();s.get('contest-prev').handlers.click();await s.flush();
 assert.equal(s.requests.at(-1),`/api/contests?before=${hour-3599}`);
 assert.match(s.get('contest-mine').textContent,/-\$C 50.00 won \/ lost/);
 assert.equal(s.get('contest-winner').textContent,'Winner: <Player> · -$C 50.00 net');
});
test('older history uses the server cursor and the hour selector selects a result',async()=>{
 const s=setup();await s.flush();s.get('contest-older').handlers.click();await s.flush();
 assert.equal(s.requests.at(-1),`/api/contests?before=${hour-7200}`);
 s.get('contest-period').value='2';
 s.get('contest-period').handlers.change();
 assert.equal(s.get('contest-period').value,'2');
});
test('daily grant remains available while the previous winner awaits settlement',async()=>{
 const s=setup();s.data.contests[1].state='awaiting_settlement';await s.flush();
 assert.equal(s.get('contest-wallet').textContent,'$C 20,000.00');
 assert.equal(s.get('all-time-leaders').children.length,2);
 assert.equal(s.get('all-time-leaders').children[0].children[1].textContent,'Alpha');
 assert.equal(s.get('all-time-leaders').children[0].children[2].textContent,'$C 90.00');
 assert.match(s.get('all-time-mine').textContent,/Your rank: 2 · \$C 25\.00/);
 assert.match(s.get('contest-reset-note').textContent,/Today's daily grant is \$C 10,000.00/);
 assert.match(s.get('contest-reset-note').textContent,/Stay logged on and active/);
 assert.match(s.get('contest-reset-note').textContent,/earn another \$C 10,000.00 this hour/);
 assert.equal(s.get('contest-winner').textContent,'Winner declared after all hourly predictions settle.');
});
test('lookup with no recorded hour clears stale results',async()=>{
 const s=setup();await s.flush();s.data.contests=[];s.data.next_before=null;
 s.get('contest-prev').handlers.click();await s.flush();
 assert.equal(s.get('contest-title').textContent,'No recorded contest for this hour');
 assert.equal(s.get('contest-leaders').children.length,0);
 assert.equal(s.get('contest-older').disabled,true);
});

test('hour arrows move in both directions and stop at the current hour',async()=>{
 const s=setup();await s.flush();
 assert.equal(s.get('contest-next').disabled,true);
 s.get('contest-prev').handlers.click();await s.flush();
 assert.equal(s.get('contest-period').value,'2');
 assert.equal(s.get('contest-next').disabled,false);
 s.get('contest-next').handlers.click();await s.flush();
 assert.equal(s.get('contest-period').value,'3');
 assert.equal(s.get('contest-next').disabled,true);
});
test('browsing older results preserves the recent history',async()=>{
 const s=setup();await s.flush();
 const recentRows=s.get('contest-history').children.length;
 s.get('contest-prev').handlers.click();await s.flush();
 assert.equal(s.get('contest-history').children.length,recentRows);
 assert.equal(s.requests.at(-2),'/api/contests');

});

test('current hour button returns from an older result to live standings',async()=>{
 const s=setup();await s.flush();
 s.get('contest-prev').handlers.click();await s.flush();
 s.get('contest-current').handlers.click();await s.flush();
 assert.equal(s.requests.at(-1),'/api/contests');
 assert.equal(s.get('contest-period').value,'3');
 assert.equal(s.get('contest-next').disabled,true);
});

test('selected hour shows its local timezone and updates when navigating',async()=>{
 const s=setup();await s.flush();
 const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
 const initial=s.get('contest-local-hour').textContent;
 assert.ok(initial.includes(zone));
 assert.match(initial,/Local time:/);
 s.get('contest-prev').handlers.click();await s.flush();
 assert.notEqual(s.get('contest-local-hour').textContent,initial);
 assert.ok(s.get('contest-local-hour').textContent.includes(zone));
});

test('find hour icon opens lookup and submitting selects a GMT hour',async()=>{
 const s=setup();await s.flush();
 s.get('contest-find-panel').hidden=true;
 s.get('contest-find').handlers.click();
 assert.equal(s.get('contest-find-panel').hidden,false);
 assert.equal(s.get('contest-date').focused,true);
 s.get('contest-date').value=new Date((hour-3600)*1000).toISOString().slice(0,16);
 s.get('contest-find-panel').handlers.submit({preventDefault(){}});await s.flush();
 assert.equal(s.get('contest-period').value,'2');
 assert.equal(s.get('contest-find-panel').hidden,true);
 assert.equal(s.get('contest-find')['aria-expanded'],'false');
});
test('find hour rejects future dates without navigating',async()=>{
 const s=setup();await s.flush();const count=s.requests.length;
 s.get('contest-date').value=new Date((hour+7200)*1000).toISOString().slice(0,16);
 s.get('contest-find-panel').handlers.submit({preventDefault(){}});await s.flush();
 assert.equal(s.requests.length,count);
 assert.match(s.get('contest-find-error').textContent,/current or previous/);
});

test('standings load when the account arrives instead of waiting for the poll',async()=>{
 const s=setup({user:null});
 await s.flush();
 assert.equal(s.requests.length,0);
 s.account.user={id:1};
 s.listeners['account-update'].forEach(fn=>fn());
 await s.flush();
 assert.equal(s.requests[0],'/api/contests');
 assert.equal(s.get('contest-period').value,'3');
 assert.match(s.get('contest-title').textContent,/GMT/);
 const page=fs.readFileSync(require('node:path').join(__dirname,'../../src/frontend/contests.html'),'utf8');
 assert.equal((page.match(/Return to Play/g)||[]).length,1);
 assert.equal(page.includes('data-logout'),false);
 assert.match(page,/id="all-time-leaders"/);
 assert.match(page,/role="tablist"/);
 assert.match(page,/aria-controls="contest-hour"[^>]*>Hour/);
 assert.match(page,/id="hourly-history"[^>]*hidden/);
});
test('leaderboard search filters players and settlement chart lists recent hours',async()=>{
 const s=setup();
 s.data.contests[0].leaders=[
  {rank:1,name:'Alpha',score_cents:12000,predictions:2,pending:0},
  {rank:2,name:'Bravo',score_cents:8000,predictions:1,pending:0},
  {rank:3,name:'Charlie',score_cents:-500,predictions:3,pending:1},
 ];
 await s.flush();
 assert.equal(s.get('contest-leaders').children.length,3);
 assert.equal(s.get('contest-podium').children.length,3);
 assert.ok(s.get('history-chart').children.length>=1);
 s.get('leaderboard-search').value='bra';
 s.get('leaderboard-search').handlers.input();
 assert.equal(s.get('contest-leaders').children.length,1);
 assert.equal(s.get('contest-leaders').children[0]['data-player'],'Bravo');
 assert.match(s.get('leaderboard-search-status').textContent,/1 match/);
 s.get('leaderboard-search').value='zzz';
 s.get('leaderboard-search').handlers.input();
 assert.equal(s.get('contest-leaders').children.length,0);
 assert.equal(s.get('contest-empty').hidden,false);
 assert.match(s.get('contest-empty').textContent,/No players match/);
});
