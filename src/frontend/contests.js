/** @module contests
 * Display daily and hourly credit tallies, final winners, and paginated GMT history.
 */
(() => {
  const /** Find a contest interface node. */ $=id=>document.getElementById(id);
  const /** Format GMT period boundaries. */ utc=seconds=>new Date(seconds*1000).toISOString().slice(0,16).replace('T',' ')+' GMT';
  const /** Format integer hundredths of a credit. */ credits=cents=>'$C '+(Math.abs(cents)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const /** Format an hourly gain or loss. */ signed=cents=>(cents>0?'+':cents<0?'-':'')+credits(cents);
  const /** Describe a gift-card pool or award in USD. */ prizeLabel=p=>`$${(p.amount/100).toFixed(2)} gift card`;
  let snapshot=null,busy=false,before=null,chooseHour=null,followCurrent=true,recent=[],selectedHour=null,playerQuery='';
  /** Paint the lifetime stake leaderboard, top 10, with the caller's rank. */ function renderAllTime(board){
    const body=$('all-time-leaders');
    body.replaceChildren();
    const leaders=board?.leaders||[];
    for(const row of leaders){
      const tr=document.createElement('tr');
      if(row.rank<=3)tr.className='podium-'+row.rank;
      const rank=document.createElement('td');
      rank.textContent=String(row.rank);
      if(row.rank===1)rank.setAttribute('data-medal','1');
      tr.append(rank);
      for(const value of [row.name,credits(row.score_cents),row.predictions]){
        const td=document.createElement('td');td.textContent=value;tr.append(td);
      }
      body.append(tr);
    }
    $('all-time-empty').hidden=leaders.length>0;
    $('all-time-count').textContent=leaders.length?`Top ${Math.min(leaders.length,10)}`:'';
    const mine=board?.mine;
    $('all-time-mine').textContent=mine?`Your rank: ${mine.rank} · ${credits(mine.score_cents)}`:'You have no all-time points yet.';
  }
  /** Fill a standings table body from top-10 leader rows. */ function fillLeaders(bodyId,emptyId,period,{searchable=false}={}){
    const body=$(bodyId);body.replaceChildren();
    const query=searchable?playerQuery.trim().toLowerCase():'';
    let visible=0;
    for(const row of period?.leaders||[]){
      const match=!query||row.name.toLowerCase().includes(query);
      if(searchable&&!match)continue;
      visible+=1;
      const tr=document.createElement('tr');
      if(row.rank<=3)tr.className='podium-'+row.rank;
      tr.setAttribute('data-player',row.name);
      const rank=document.createElement('td');
      rank.textContent=String(row.rank);
      if(row.rank===1)rank.setAttribute('data-medal','1');
      tr.append(rank);
      for(const value of [row.name,signed(row.score_cents),row.predictions,row.pending]){const td=document.createElement('td');td.textContent=value;tr.append(td);}
      body.append(tr);
    }
    const empty=$(emptyId);
    if(searchable){
      empty.hidden=visible>0;
      empty.textContent=period?.leaders?.length?(query?'No players match that search.':'No entries in this hour.'):(query?'No players match that search.':'No entries in this hour.');
      const status=$('leaderboard-search-status');
      if(status)status.textContent=query?(visible?`${visible} match${visible===1?'':'es'} in top 10`:'No matches in top 10'):'';
    }else{
      empty.hidden=!!period?.leaders?.length;
    }
  }
  /** Render a compact podium for the selected hour's top three. */ function renderPodium(period){
    const podium=$('contest-podium');
    if(!podium)return;
    podium.replaceChildren();
    const leaders=(period?.leaders||[]).filter(row=>row.rank<=3).slice(0,3);
    if(!leaders.length){podium.hidden=true;podium.setAttribute('aria-hidden','true');return;}
    podium.hidden=false;podium.setAttribute('aria-hidden','false');
    const order=leaders.length>=3?[leaders.find(r=>r.rank===2),leaders.find(r=>r.rank===1),leaders.find(r=>r.rank===3)].filter(Boolean):leaders;
    for(const row of order){
      const card=document.createElement('article');
      card.className=`podium-card podium-card-${row.rank}`;
      card.setAttribute('data-rank',String(row.rank));
      const place=document.createElement('span');place.className='podium-place';place.textContent=row.rank===1?'1st':row.rank===2?'2nd':'3rd';
      const name=document.createElement('strong');name.textContent=row.name;
      const score=document.createElement('span');score.className='podium-score';score.textContent=signed(row.score_cents);
      card.append(place,name,score);podium.append(card);
    }
  }
  /** Paint a scrollable 24h settlement pulse from recent hours. */ function renderHistoryChart(hours){
    const chart=$('history-chart');
    if(!chart)return;
    chart.replaceChildren();
    const rows=[...hours].sort((a,b)=>a.starts_at-b.starts_at);
    if(!rows.length){
      const empty=document.createElement('p');empty.className='history-chart-empty';empty.textContent='Settlement bars appear as hours close.';
      chart.append(empty);return;
    }
    const scores=rows.map(hour=>{
      if(hour.mine&&Number.isFinite(hour.mine.score_cents))return hour.mine.score_cents;
      if(hour.winners?.[0]&&Number.isFinite(hour.winners[0].score_cents))return hour.winners[0].score_cents;
      return 0;
    });
    const peak=Math.max(1,...scores.map(Math.abs));
    for(const [index,hour] of rows.entries()){
      const score=scores[index];
      const button=document.createElement('button');
      button.type='button';button.className='history-bar';
      button.setAttribute('role','listitem');
      button.setAttribute('data-state',hour.state);
      if(selectedHour===hour.starts_at)button.setAttribute('data-selected','true');
      button.setAttribute('data-tone',score>0?'up':score<0?'down':'flat');
      const height=Math.max(8,Math.round(Math.abs(score)/peak*100));
      if(!button.style)button.style={};
      if(typeof button.style.setProperty==='function'){
        button.style.setProperty('--bar',`${height}%`);
        button.style.setProperty('--rise',`${0.04*index}s`);
      }else{
        button.style['--bar']=`${height}%`;
        button.style['--rise']=`${0.04*index}s`;
      }
      button.title=`${utc(hour.starts_at)} · ${hour.state.replaceAll('_',' ')} · ${hour.mine?signed(hour.mine.score_cents):(hour.winners?.[0]?signed(hour.winners[0].score_cents):'—')}`;
      button.setAttribute('aria-label',button.title);
      const stem=document.createElement('span');stem.className='history-bar-stem';stem.setAttribute('aria-hidden','true');
      const label=document.createElement('span');label.className='history-bar-label';label.textContent=utc(hour.starts_at).slice(11,16);
      const value=document.createElement('span');value.className='history-bar-value';value.textContent=hour.mine?signed(hour.mine.score_cents):(hour.state==='final'?(hour.winners?.[0]?signed(hour.winners[0].score_cents):'0'):'…');
      button.append(value,stem,label);
      button.addEventListener('click',()=>jump(hour.starts_at));
      chart.append(button);
    }
    const selected=chart.querySelector('[data-selected="true"]');
    if(selected&&chart.clientWidth){
      const left=selected.offsetLeft-(chart.clientWidth-selected.offsetWidth)/2;
      chart.scrollLeft=Math.max(0,left);
    }
  }
  /** Build period choices while retaining the selection within the loaded history page. */ function periods(){
    const selected=$('contest-period').value;
    $('contest-period').replaceChildren();
    for(const period of snapshot.contests){
      const option=document.createElement('option');option.value=String(period.id);option.textContent=`${utc(period.starts_at)} · ${period.state.replaceAll('_',' ')}`;$('contest-period').append(option);
    }
    if(followCurrent)chooseHour=snapshot.wallet.starts_at;
    const target=chooseHour===null?(snapshot.contests.find(p=>String(p.id)===selected)||snapshot.contests[0]):snapshot.contests.find(p=>p.starts_at===chooseHour);
    if(target)$('contest-period').value=String(target.id);
    else if(chooseHour!==null)$('contest-period').value='';
    selectedHour=target?.starts_at??chooseHour??selectedHour;
    chooseHour=null;
    render();
  }
  /** Render wallet, daily board, selected hour, personal history, and winners. */ function render(){
    if(!snapshot)return;
    const wallet=snapshot.wallet;
    const spendable=wallet.remaining_cents+(wallet.hourBonusPending?wallet.hourBonusCredits*100:0);
    $('contest-wallet').textContent=credits(spendable);
    $('contest-reset').textContent=utc(wallet.resets_at);
    $('contest-tally').textContent=signed(wallet.net_cents);
    renderAllTime(snapshot.allTime);
    const dailyNote=wallet.dailyBonusEligible
      ?` Today's daily grant is ${credits(wallet.dailyBonusCredits*100)} (signup day, or you were active in the prior 24 hours).`
      :` No daily grant today—stay active on a GMT day to unlock the next day's ${credits(wallet.dailyCredits*100)} daily bonus.`;
    const bonusNote=wallet.hourGranted
      ?` This hour's ${credits(wallet.hourlyCredits*100)} bonus is already in your balance. Keep playing and stay logged on for the next hour's free credits.`
      :` Stay logged on and active, or place a prediction, to earn another ${credits(wallet.hourBonusCredits*100)} this hour.`;
    $('contest-reset-note').textContent=`${dailyNote}${bonusNote} Settled winnings can be reused today. Unused credits do not carry past 00:00 GMT. End-of-day processing resets balances and finalizes yesterday's daily board after settlements complete.`;
    const previous=snapshot.previousDaily,dayReset=snapshot.dayReset;
    $('previous-daily-title').textContent=previous?`Top 10 · ${utc(previous.starts_at).slice(0,10)}`:'Top 10 · Yesterday';
    $('previous-daily-state').textContent=previous?({final:'FINAL DAILY RESULTS',open:'STILL OPEN',upcoming:'UPCOMING',awaiting_settlement:'AWAITING SETTLEMENT'}[previous.state]):'PREVIOUS DAY';
    $('previous-daily-participants').textContent=previous?`${previous.participants} players`:'';
    $('previous-daily-winner-line').textContent=previous?.state==='final'
      ?(previous.winners.length?`Daily winner${previous.winners.length>1?'s':''}: ${previous.winners.map(row=>row.name).join(', ')} · ${signed(previous.winners[0].score_cents)} net`:'No winner — no entries.')
      :(previous?'Waiting for every prediction from that day to settle.':'No previous daily contest yet.');
    $('previous-daily-reset').textContent=dayReset
      ?`Day reset processed ${utc(dayReset.processed_at)} · accounts rolled to the new GMT day${dayReset.finalized?' · leaderboard final':''}.`
      :'End-of-day reset runs automatically after 00:00 GMT.';
    $('previous-daily-mine').textContent=previous?.mine?`Your rank: ${previous.mine.rank} · ${signed(previous.mine.score_cents)} won / lost · ${previous.mine.pending} pending`:'You had no entries that day.';
    fillLeaders('previous-daily-leaders','previous-daily-empty',previous);
    const daily=snapshot.daily;
    $('daily-title').textContent=daily?`Top 10 · ${utc(daily.starts_at)} – ${utc(daily.ends_at)}`:'Top 10 · Daily';
    $('daily-state').textContent=daily?({final:'FINAL DAILY RESULTS',open:'LIVE · TODAY',upcoming:'UPCOMING',awaiting_settlement:'AWAITING SETTLEMENT'}[daily.state]):'TODAY';
    $('daily-participants').textContent=daily?`${daily.participants} players`:'';
    $('daily-prize-pool').textContent=daily?.prizes.length?`Reserved pools: ${daily.prizes.map(p=>prizeLabel(p)+' · '+p.description).join(' / ')}`:'Recognition only · No daily prize pool scheduled.';
    $('daily-mine').textContent=daily?.mine?`Your rank: ${daily.mine.rank} · ${signed(daily.mine.score_cents)} won / lost · ${daily.mine.pending} pending`:'You have no entries today yet.';
    $('daily-winner-line').textContent=daily?.state==='final'?(daily.winners.length?`Daily winner${daily.winners.length>1?'s':''}: ${daily.winners.map(row=>row.name).join(', ')} · ${signed(daily.winners[0].score_cents)} net`:'No winner — no entries.'):'Live top 10 for today. Final winners lock after 00:00 GMT once every prediction settles.';
    fillLeaders('daily-leaders','daily-empty',daily);
    const period=snapshot.contests.find(p=>String(p.id)===$('contest-period').value);
    const current=snapshot.wallet.starts_at;
    const localZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
    const localFormat=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZone:localZone,timeZoneName:'short'});
    $('contest-local-hour').textContent=selectedHour===null?`Local timezone: ${localZone}`:`Local time: ${localFormat.format(new Date(selectedHour*1000))} – ${localFormat.format(new Date((selectedHour+3600)*1000))} · ${localZone}`;
    $('contest-prev').disabled=busy||selectedHour===null;
    $('contest-next').disabled=busy||selectedHour===null||selectedHour>=current;
    $('contest-title').textContent=period?`${utc(period.starts_at)} – ${utc(period.ends_at)}`:'No recorded contest for this hour';
    $('contest-state').textContent=period?({final:'FINAL RESULTS',open:'LIVE · PROVISIONAL',upcoming:'UPCOMING',awaiting_settlement:'AWAITING SETTLEMENT'}[period.state]):'NO ENTRIES';
    $('contest-participants').textContent=period?`${period.participants} players`:'';
    $('contest-prize-pool').textContent=period?.prizes.length?`Reserved pools: ${period.prizes.map(p=>prizeLabel(p)+' · '+p.description).join(' / ')}`:'Recognition only · No prize pool scheduled.';
    $('contest-mine').textContent=period?.mine?`Your rank: ${period.mine.rank} · ${signed(period.mine.score_cents)} won / lost · ${period.mine.pending} pending`:'You have no entries in this hour.';
    $('contest-winner').textContent=period?.state==='final'?(period.winners.length?`Winner${period.winners.length>1?'s':''}: ${period.winners.map(row=>row.name).join(', ')} · ${signed(period.winners[0].score_cents)} net`:'No winner — no entries.'):'Winner declared after all hourly predictions settle.';
    renderPodium(period);
    fillLeaders('contest-leaders','contest-empty',period,{searchable:true});
    const historyHours=recent.filter(p=>p.state!=='upcoming'&&p.starts_at>snapshot.wallet.starts_at-86400&&p.starts_at<=snapshot.wallet.starts_at);
    renderHistoryChart(historyHours);
    $('contest-history').replaceChildren();
    for(const hour of historyHours.slice().reverse()){
      const tr=document.createElement('tr'),cell=document.createElement('td'),button=document.createElement('button');
      if(selectedHour===hour.starts_at)tr.className='history-selected';
      button.type='button';button.textContent=utc(hour.starts_at);button.addEventListener('click',()=>{jump(hour.starts_at);});cell.append(button);tr.append(cell);
      const winner=hour.state==='final'?(hour.winners.map(row=>row.name).join(', ')||'No entries'):'Pending';
      for(const value of [hour.mine?signed(hour.mine.score_cents):'—',hour.mine?.pending||0,hour.state.replaceAll('_',' '),winner]){const td=document.createElement('td');td.textContent=value;tr.append(td);}
      $('contest-history').append(tr);
    }
    $('contest-older').disabled=busy||snapshot.next_before===null;
    $('contest-awards').replaceChildren();
    for(const prize of snapshot.prizes){const li=document.createElement('li');li.textContent=`${prizeLabel(prize)} · ${prize.description} · ${prize.status} · Contest #${prize.contest_id}`;$('contest-awards').append(li);}
    if(!snapshot.prizes.length){const li=document.createElement('li');li.textContent='No prize awards yet.';$('contest-awards').append(li);}
  }
  /** Fetch a bounded history page while retaining the current view on failure. */ async function refresh(){
    if(busy||document.hidden||!window.Predict60Account.user)return;
    busy=true;
    for(const id of ['contest-refresh','contest-current','contest-older','contest-prev','contest-next'])$(id).disabled=true;
    try{
      if(before!==null){
        const latest=await fetch('/api/contests');
        const latestData=await latest.json();
        if(!latest.ok)throw Error(latestData.error||'Could not load recent contests.');
        recent=latestData.contests;
      }
      const response=await fetch('/api/contests'+(before===null?'':`?before=${before}`));
      const data=await response.json();
      if(!response.ok)throw Error(data.error||'Could not load contests.');
      snapshot=data;if(before===null)recent=data.contests;periods();$('contest-status').textContent='Updated '+new Date().toLocaleTimeString()+'. Results refresh every 15 seconds.';
    }catch(error){$('contest-status').textContent=error.message;}
    finally{busy=false;for(const id of ['contest-refresh','contest-current'])$(id).disabled=false;$('contest-older').disabled=!snapshot||snapshot.next_before===null;
      $('contest-prev').disabled=selectedHour===null;
      $('contest-next').disabled=selectedHour===null||selectedHour>=snapshot?.wallet.starts_at;}
  }
  /** Load a particular GMT hour, including older records outside the current page. */ function jump(hour){
    if(busy)return;
    showContestTab('contest-hour');
    followCurrent=false;chooseHour=hour;before=hour+1;refresh();
  }
  /** Show one contest board and keep the tablist in sync. */ function showContestTab(panelId){
    if(typeof document.querySelectorAll!=='function')return;
    const tabs=[...document.querySelectorAll('.contest-tab')];
    for(const tab of tabs){
      const selected=tab.getAttribute('aria-controls')===panelId;
      tab.setAttribute('aria-selected',String(selected));
      tab.tabIndex=selected?0:-1;
      const panel=document.getElementById(tab.getAttribute('aria-controls'));
      if(panel)panel.hidden=!selected;
    }
  }
  $('contest-period').addEventListener('change',()=>{followCurrent=false;selectedHour=snapshot.contests.find(p=>String(p.id)===$('contest-period').value)?.starts_at??null;render();});
  $('contest-refresh').addEventListener('click',refresh);
  $('contest-current').addEventListener('click',()=>{if(busy)return;followCurrent=true;before=null;refresh();});
  $('contest-older').addEventListener('click',()=>{if(busy||snapshot?.next_before==null)return;followCurrent=false;before=snapshot.next_before;refresh();});
  $('contest-prev').addEventListener('click',()=>{if(selectedHour!==null)jump(selectedHour-3600);});
  $('contest-next').addEventListener('click',()=>{if(selectedHour!==null&&selectedHour<snapshot.wallet.starts_at)jump(selectedHour+3600);});
  $('leaderboard-search')?.addEventListener('input',()=>{playerQuery=$('leaderboard-search').value||'';if(snapshot){
    const period=snapshot.contests.find(p=>String(p.id)===$('contest-period').value);
    fillLeaders('contest-leaders','contest-empty',period,{searchable:true});
  }});
  /** Open the date-time lookup only when requested. */
  $('contest-find').addEventListener('click',()=>{
    const panel=$('contest-find-panel');
    panel.hidden=!panel.hidden;
    $('contest-find').setAttribute('aria-expanded',String(!panel.hidden));
    if(!panel.hidden){
      const current=snapshot?.wallet.starts_at??Math.floor(Date.now()/3600000)*3600;
      $('contest-date').max=new Date(current*1000).toISOString().slice(0,16);
      $('contest-date').value=new Date((selectedHour??current)*1000).toISOString().slice(0,16);
      $('contest-find-error').textContent='';
      $('contest-date').focus();
    }
  });
  /** Close lookup and return keyboard focus to its icon. */
  function closeLookup(){
    $('contest-find-panel').hidden=true;
    $('contest-find').setAttribute('aria-expanded','false');
    $('contest-find').focus();
  }
  $('contest-find-close').addEventListener('click',closeLookup);
  $('contest-find-panel').addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();closeLookup();}});
  $('contest-find-panel').addEventListener('submit',event=>{
    event.preventDefault();
    if(busy)return;
    const value=$('contest-date').value,hour=value?Date.parse(value+'Z')/1000:NaN;
    if(!Number.isFinite(hour)||hour>Date.now()/1000){$('contest-find-error').textContent='Choose a current or previous GMT hour.';return;}
    $('contest-find-error').textContent='';
    closeLookup();
    jump(Math.floor(hour/3600)*3600);
  });
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
  setInterval(refresh,15000);
  /** Paint the current hour as soon as the session is known, instead of waiting for the 15s poll. */
  function openBoard(){
    if(!window.Predict60Account?.user)return false;
    refresh();
    return true;
  }
  if(!openBoard()){
    const onReady=()=>{if(openBoard())window.removeEventListener('account-update',onReady);};
    window.addEventListener('account-update',onReady);
    window.Predict60Account?.loaded?.then(()=>openBoard());
  }
  if(typeof document.querySelectorAll==='function'){
    const tabs=[...document.querySelectorAll('.contest-tab')];
    const tablist=document.querySelector('.contest-tabs');
    tabs.forEach(tab=>tab.addEventListener('click',()=>showContestTab(tab.getAttribute('aria-controls'))));
    tablist?.addEventListener('keydown',event=>{
      const step=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:event.key==='Home'?0:event.key==='End'?tabs.length-1:null;
      if(step===null)return;
      event.preventDefault();
      const current=Math.max(0,tabs.findIndex(tab=>tab.getAttribute('aria-selected')==='true'));
      const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(current+step+tabs.length)%tabs.length;
      tabs[next].focus();
      showContestTab(tabs[next].getAttribute('aria-controls'));
    });
    const hash=typeof location!=='undefined'?(location.hash||'').replace(/^#/,''):'';
    if(tabs.some(tab=>tab.getAttribute('aria-controls')===hash))showContestTab(hash);
  }
})();
