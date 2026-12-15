/** @module app
 * Render prediction intervals, direct order placement, live purchase quotes, and saved positions.
 */
(() => {
  'use strict';
  const {markets,quote,outcome,initialBalance}=window.PredictModel;
  const elements=new Map();
  const /** Find an interface element by its stable DOM identifier. */ $=id=>{if(!elements.has(id))elements.set(id,document.getElementById(id));return elements.get(id);};
  const sideButtons=[...document.querySelectorAll('[data-side]')];
  const stakePresets=document.querySelector('.stake-presets');
  const marketElements=new Map();
  const /** Format an instrument price with the active or supplied instrument precision. */ price=value=>window.PredictCoins.formatPrice(value,window.PredictModel.coin.symbol);
  const currency=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const /** Format game credits without changing the USD market-price display. */ money=value=>(value<0?'-':'')+'$C '+currency.format(Math.abs(value));
  const shareFormatter=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
  const /** Format fractional prediction shares for display. */ shares=value=>shareFormatter.format(value);
  const account=window.Predict60Account;
  let pendingPositions=[];
  const predictionIndex=new Map();
  const /** Build an instrument, interval, and start-time key to distinguish orders in repeated hours. */ predictionKey=(coin,id,start)=>`${coin}:${id}:${start}`;
  /** Find saved predictions matching an instrument and exact interval start. */ function segmentPredictions(selected){
    const model=window.PredictModel;
    return account.user&&model.feedMode!=='demo'?predictionIndex.get(predictionKey(model.coin.symbol,selected.id,selected.startsAt))||[]:[];
  }
  /** Prefer frozen settlement strike/close so hour cards cannot disagree with Won/Lost. */ function settlementBenchmarks(selected){
    const settled=segmentPredictions(selected).find(p=>p.settled_at!=null&&Number.isFinite(p.strike)&&Number.isFinite(p.close_price));
    return settled?{strike:settled.strike,close:settled.close_price}:null;
  }
  const /** Update a DOM text node only when the displayed value changes. */ setText=(element,value)=>{if(element.textContent!==value)element.textContent=value;};
  let market=markets.find(m=>m.id==='15-2'),side=null,initialMarketChosen=false,submitting=false,budgetMarketKey=null;
  const /** Return the signed-in account balance in credits or the initial preview balance. */ balance=()=>account.user?(account.contestWallet?.remaining_cents||0)/100:initialBalance;
  /** Limit each prediction by the spendable contest balance (daily plus any still-pending hourly grant). */ function budgetAvailable(){
    const wallet=account.contestWallet;
    const bonus=account.user&&wallet?.hourBonusPending?Number(wallet.hourBonusCredits)||0:0;
    return Math.max(0,balance()+bonus);
  }
  /** Rebuild numeric stake chips from the spendable balance; keep MAX as the full-balance shortcut. */
  function syncStakePresets(available,open){
    if(!stakePresets)return;
    const amounts=window.PredictModel.stakePresets(available);
    const maxButton=stakePresets.querySelector('[data-stake="max"]');
    stakePresets.querySelectorAll('[data-stake]:not([data-stake="max"])').forEach(button=>button.remove());
    const fragment=document.createDocumentFragment();
    for(const amount of amounts){
      const button=document.createElement('button');
      button.type='button';
      button.dataset.stake=String(amount);
      button.textContent=String(amount);
      button.disabled=!open;
      fragment.append(button);
    }
    stakePresets.insertBefore(fragment,maxButton||null);
    if(maxButton)maxButton.disabled=!open||available<1;
  }
  /** Show a transient accessible status message to the user. */ function notify(message) {
    $('notification').textContent=message;$('notification').classList.add('visible');
    clearTimeout(notify.timer);notify.timer=setTimeout(()=>$('notification').classList.remove('visible'),4500);
  }
  /** Read the market model readiness checks used to block invalid order submission. */ function health(){return window.PredictModel.dataStatus(window.PredictModel,market);}
  /** Show insufficient credit state only for a loaded, signed-in open-market ticket. */ function renderCreditState(){
    const exhausted=account.ready&&!!account.user&&market.status==='open'&&budgetAvailable()<=0;
    $('no-credits-banner').hidden=!exhausted;
    return exhausted;
  }
  /** Wall time for live ticket odds so open panes do not wait on the 1s chart tick. */ function liveNow(){
    const model=window.PredictModel;
    return model.feedMode==='demo'?model.now:Math.max(Number(model.now)||0,Date.now());
  }
  /** Render execution state from the latest account, market, and interface state. */ function renderExecutionState(){
    const model=window.PredictModel,state=health(),exhausted=renderCreditState();
    const chance=market.status==='open'&&(state.ready||model.feedMode==='demo')?model.estimateChances(market,model.spot,liveNow(),model.volatility):null;
    $('up-chance').textContent=chance?`${chance.up}%`:'—';
    $('down-chance').textContent=chance?`${chance.down}%`:'—';
    const q=renderLivePricing(chance);

    $('price-health').textContent=model.feedMode==='demo'?'Synthetic preview':model.isHistorical?'Historical view':state.age===null?'Spot: no live update':`${model.coin.feed==='simulated'?'Simulated price':model.coin.feed==='twelvedata'?'Oil spot':'Spot'} updated ${state.age}s ago`;
    $('history-health').textContent=model.feedMode==='demo'?'Synthetic benchmarks':model.historyStatus==='ready'?'History loaded':model.historyStatus==='error'?'History unavailable':'Loading history';
    const desk=window.Predict60Category?.name||'Market';
    $('execution-health').textContent=state.ready?`${desk} ready · ${model.calibrations?.[model.coin.symbol]?'Calibrated':'Baseline'} odds`:state.reason;
    $('execution-health').style.color=state.ready?'var(--green)':'var(--amber)';
    $('submit-prediction').disabled=exhausted||submitting||!state.ready||(side!==null&&!q)||!account.ready;
    $('submit-prediction').classList.toggle('bull',side==='up');
    $('submit-prediction').classList.toggle('bear',side==='down');
    if(!submitting)$('submit-prediction').textContent=exhausted?'NO CREDITS':!state.ready?state.reason:side===null?'Pick Up or Down':!account.user?'Log in to predict →':`PREDICT ${side==='up'?'UP':'DOWN'}${chance?` · ${side==='up'?chance.up:chance.down}%`:''}`;
    sideButtons.forEach(button=>{button.disabled=exhausted||market.status!=='open'||!state.ready;});
    $('stake').disabled=exhausted||market.status!=='open';
    stakePresets?.querySelectorAll('[data-stake]').forEach(button=>{button.disabled=exhausted||market.status!=='open';});
  }
  /** Check whether an interval has reached its final five-second order cutoff. */ function pastCutoff(selected){return Number.isFinite(selected?.endsAt)&&Date.now()>=selected.endsAt-window.PredictModel.BETTING_CUTOFF_MS;}
  /** Refresh segment probabilities and benchmark movement without rebuilding cards. */ function renderChances() {
    const model=window.PredictModel;
    renderExecutionState();
    const assessment=model.coin.feed==='oilpriceapi'&&model.feedMode==='live'&&!model.isHistorical;
    const now=Date.now(),age=now-model.priceUpdatedAt;
    const fresh=model.feedMode==='demo'||(model.feedConnection==='connected'&&!model.paused&&Number.isFinite(age)&&model.priceUpdatedAt>0&&age>=-model.MAX_FUTURE_QUOTE_SKEW_MS&&age<=(model.coin.maxPriceAgeMs||model.DEFAULT_MAX_PRICE_AGE_MS));
    markets.forEach(m=>{
      const nodes=marketElements.get(m.id);
      if(!nodes?.price)return;
      const settlement=m.status==='settled'?settlementBenchmarks(m):null;
      const strike=settlement?settlement.strike:m.strike,close=settlement?settlement.close:m.close;
      if(nodes.now){
        const active=!model.isHistorical&&m.status==='open'&&model.now>=m.startsAt&&model.now<m.endsAt;
        if(nodes.now.hidden===active)nodes.now.hidden=!active;
        if(active){
          const left=`${(model.now-m.startsAt)/(m.endsAt-m.startsAt)*100}%`;
          if(nodes.now.style.left!==left)nodes.now.style.left=left;
        }
      }
      if(nodes.coin){
        const icon=model.coin.icon||'';
        if(nodes.coin.dataset.source!==icon){
          nodes.coin.hidden=!icon;nodes.coinName.hidden=!!icon;
          if(icon)nodes.coin.src=icon;
          nodes.coin.dataset.source=icon;
          nodes.coin.onerror=/** Reveal the ticker if this card's coin image cannot load. */ ()=>{nodes.coin.hidden=true;nodes.coinName.hidden=false;};
        }
        if(nodes.coin.alt!==model.coin.name)nodes.coin.alt=model.coin.name;
        setText(nodes.coinName,model.coin.symbol);
        setText(nodes.strike,m.status==='queued'?'Set at open':Number.isFinite(strike)?price(strike):'—');
        setText(nodes.countdown,model.formatCountdown({status:m.status,startsAt:m.startsAt,endsAt:m.endsAt,now:model.now}));
      }
      if(nodes.reference){
        if(nodes.reference.hidden===assessment)nodes.reference.hidden=!assessment;
        setText(nodes.reference,assessment&&Number.isFinite(model.spot)?price(model.spot):'—');
      }
      const ready=!assessment&&(m.status!=='open'||model.feedMode!=='live'||model.dataStatus(model,m,now,{allowLocked:true}).ready);
      const chances=ready?model.estimateChances(m,model.spot,model.now,model.volatility):null;
      window.PredictSegmentCard.updateOdds(nodes.up,chances?.up,'Up');
      window.PredictSegmentCard.updateOdds(nodes.down,chances?.down,'Down');
      // Open the ticket on click; only assessment/non-open/cutoff block the controls.
      // Feed/history/quote readiness still gates Predict Now inside the dialog.
      const order=assessment?{ready:false,reason:'Assessment only'}:model.dataStatus(model,m,now);
      const atCutoff=Number.isFinite(m.endsAt)&&now>=m.endsAt-model.BETTING_CUTOFF_MS;
      const directionsDisabled=assessment||m.status!=='open'||atCutoff;
      for(const node of [nodes.up,nodes.down])if(node){
        if(node.disabled!==directionsDisabled)node.disabled=directionsDisabled;
        const tip=directionsDisabled?'':order.ready?`Predict ${node.dataset?.predictSide==='down'?'Down':'Up'}`:order.reason;
        if(node.title!==tip)node.title=tip;
      }
      if(nodes.action){
        const disabled=m.status==='open'&&(assessment||atCutoff);
        if(nodes.action.disabled!==disabled)nodes.action.disabled=disabled;
        const tip=m.status!=='open'?'':order.ready?'Open prediction ticket':order.reason;
        if(nodes.action.title!==tip)nodes.action.title=tip;
      }
      if(nodes.summary){
        const readOnly=m.status!=='open';
        if(nodes.chances.hidden!==readOnly)nodes.chances.hidden=readOnly;
        if(nodes.summary.hidden===readOnly)nodes.summary.hidden=!readOnly;
        setText(nodes.summary,m.status==='queued'?'Benchmark is set when this interval opens.':Number.isFinite(strike)&&Number.isFinite(close)?`${close>=strike?'↑ Up':'↓ Down'} wins · ${price(strike)} → ${price(close)}`:'Awaiting exact settlement candles');
      }
      const current=m.status==='settled'?close:m.status==='queued'?NaN:model.spot;
      const valid=!assessment&&(m.status==='settled'||fresh)&&Number.isFinite(current)&&current>0&&Number.isFinite(strike)&&strike>0;
      if(nodes.direction.hidden===valid)nodes.direction.hidden=!valid;
      if(nodes.change.hidden===valid)nodes.change.hidden=!valid;
      const delta=current-strike,direction=valid?(delta>=0?'up':'down'):'';
      if(nodes.price.dataset.direction!==direction)nodes.price.dataset.direction=direction;
      setText(nodes.price,valid?price(current):'—');
      if(nodes.movement){
        const change=valid?window.PredictSegmentCard.priceMovement(strike,current):null;
        if(nodes.movement.hidden===!!change)nodes.movement.hidden=!change;
        setText(nodes.movement,change?change.label:'');
        const movementDirection=change?change.direction:'';
        if(nodes.movement.dataset.direction!==movementDirection)nodes.movement.dataset.direction=movementDirection;
      }
      if(!valid)return;
      const movement=(Math.abs(delta)/strike*100).toFixed(2);
      const directionClass=`segment-direction ${direction}`,changeClass=`segment-direction-change ${direction}`;
      if(nodes.direction.className!==directionClass)nodes.direction.className=directionClass;
      if(nodes.change.className!==changeClass)nodes.change.className=changeClass;
      const label=`${direction==='up'?'Up':'Down'} ${movement}% ${m.status==='settled'?'at close':'from benchmark'}`;
      if(nodes.direction.getAttribute('aria-label')!==label)nodes.direction.setAttribute('aria-label',label);
      setText(nodes.arrow,direction==='up'?'↑':'↓');
      setText(nodes.change,`${direction==='up'?'Up +':'Down −'}${movement}%`);
    });
  }
  /** Render segment predictions from the latest account, market, and interface state. */ function renderSegmentPredictions(){
    markets.forEach(m=>{
      const container=marketElements.get(m.id)?.predictions;if(!container)return;
      const saved=segmentPredictions(m);
      const stamp=marketElements.get(m.id)?.card.querySelector('.settled-stamp');
      if(stamp){
        const pending=saved.some(p=>p.settled_at==null);
        const won=saved.some(p=>p.settled_at!=null&&p.outcome===p.side);
        const lost=saved.some(p=>p.settled_at!=null&&p.outcome!==p.side);
        const wonCents=saved.filter(p=>p.settled_at!=null&&p.outcome===p.side).reduce((total,p)=>total+(p.payout_cents||0)-p.cost_cents,0);
        const lostCents=saved.filter(p=>p.settled_at!=null&&p.outcome!==p.side).reduce((total,p)=>total+p.cost_cents,0);
        const winLabel=`Win +${currency.format(wonCents/100)}`,lossLabel=`Loss −${currency.format(lostCents/100)}`;
        if(!saved.length||pending){
          stamp.textContent=!saved.length?'No wager':'Awaiting settlement';
        }else{
          const resultLabels=[];
          if(won){const label=document.createElement('span');label.className='segment-win';label.textContent=winLabel;resultLabels.push(label);}
          if(lost){const label=document.createElement('span');label.className='segment-loss';label.textContent=lossLabel;resultLabels.push(label);}
          stamp.replaceChildren(...resultLabels);
        }
        stamp.title=!saved.length?'No wager in this segment':pending?'Waiting for all your wagers to settle':`Net result: ${money((wonCents-lostCents)/100)}. Winnings exclude the original wager cost.`;
        stamp.classList.toggle('has-wager',saved.length>0);
        stamp.classList.toggle('won',!pending&&won&&!lost);
        stamp.classList.toggle('lost',!pending&&lost&&!won);
        stamp.removeAttribute('aria-hidden');
      }
      container.replaceChildren(...saved.map(p=>{
        const status=p.settled_at==null?'pending':p.outcome===p.side?'won':'lost';
        const badge=document.createElement('span');
        badge.className=`segment-prediction play-prediction-tag ${p.side}${status==='won'?' won':status==='lost'?' lost':''}`;
        badge.replaceChildren(`${p.side==='up'?'↑':'↓'} ${shares(p.cost_cents/100)} @ ${p.cents}%`);
        if(status==='won'||status==='lost'){
          const result=document.createElement('span');
          result.className=`prediction-result ${status}`;
          result.textContent=status==='won'?' Won':' Lost';
          badge.append(result);
        }
        const date=Number.isFinite(m.startsAt)?new Date(m.startsAt).toISOString().slice(0,10):'';
        const interval=[p.coin,date,m.start&&m.end?`${m.start} – ${m.end} UTC`:''].filter(Boolean).join(' · ');
        const label=[`Your ${p.side==='up'?'Up':'Down'} prediction · ${money(p.cost_cents/100)} at ${p.cents}% · ${status==='pending'?'Pending':status==='won'?'Won':'Lost'}`,
          interval,p.settled_at!=null&&Number.isFinite(p.payout_cents)?`Return: ${money(p.payout_cents/100)}`:''].filter(Boolean).join('\n');
        badge.tabIndex=0;
        badge.title=label;badge.setAttribute('aria-label',label);
        return badge;
      }));
      container.hidden=!saved.length;
    });
  }
  let marketsStructureKey='';
  /** Signature for hour/coin/id set and status/benchmark fields that need card markup. */ function marketsStructureSignature(){
    const model=window.PredictModel;
    return `${model.hour}|${model.coin?.symbol}|${markets.map(m=>`${m.id}:${m.status}:${m.strike}:${m.close}:${m.startsAt}`).join(',')}`;
  }
  /** Render markets from the latest account, market, and interface state. */ function renderMarkets(force=false) {
    const signature=marketsStructureSignature();
    const grid=$('market-grid');
    if(!force&&signature===marketsStructureKey&&marketElements.size){
      renderSegmentPredictions();
      renderChances();
      return;
    }
    marketsStructureKey=signature;
    // Key scroll reset on the UTC hour only — coin is part of PredictModel.hour and must not re-pan the timeline.
    const hourKey=String(window.PredictModel.displayHour??'');
    const resetScroll=grid.dataset.hour!==hourKey||grid.dataset.scrollPending==='true';
    if(grid.dataset.hour!==hourKey)delete grid.dataset.selection;
    grid.dataset.hour=hourKey;
    grid.dataset.scrollPending=String(grid.offsetParent===null);
    grid.innerHTML=window.PredictModel.MARKET_DURATIONS.map(minutes=>{
      const items=markets.filter(m=>m.minutes===minutes);
      return `<div class="tier" data-duration="${minutes}"><div class="tier-label"><span>${minutes}m</span><img class="tier-coin-icon" width="24" height="24" alt="">${minutes<=5?`<div class="tier-tools"><button type="button" data-tier-now="${minutes}" aria-label="Show current ${minutes}-minute market">Now</button><button type="button" data-tier-detail="${minutes}" aria-label="Select current ${minutes}-minute interval">Select</button></div>`:''}</div><div class="tier-cards" style="--columns:${items.length}" ${minutes<=5?`role="group" aria-label="Twelve five-minute markets aligned with the hourly chart."`:''}>${items.map(m=>{
        return window.PredictSegmentCard.markup(m,{selected:grid.dataset.selection===`${m.id}:${m.startsAt}`});
      }).join('')}</div></div>`;
    }).join('');
    grid.querySelectorAll('.tier-cards').forEach(row=>{
      if(resetScroll&&row.closest('[data-duration]').dataset.duration==='5'){
        const active=row.querySelector('.market-card.open');
        const timeline=$('hour-overview');
        const gutter=row.closest('[data-duration]').querySelector('.tier-label').offsetWidth;
        if(active)timeline.scrollLeft=Math.max(0,active.getBoundingClientRect().left-timeline.getBoundingClientRect().left+timeline.scrollLeft-gutter-12);
      }
    });
    grid.querySelectorAll('.tier-coin-icon').forEach(icon=>{
      icon.src=window.PredictModel.coin.icon||'assets/coins/btc.svg';
      icon.alt=window.PredictModel.coin.symbol;
    });
    marketElements.clear();
    grid.querySelectorAll('[data-market]').forEach(card=>{
      marketElements.set(card.dataset.market,{card,action:card.querySelector('.segment-action'),now:card.querySelector('[data-segment-now]'),reference:card.querySelector('[data-reference-price]'),predictions:card.querySelector('[data-predictions]'),up:card.querySelector('.segment-odds-up'),down:card.querySelector('.segment-odds-down'),price:card.querySelector('.segment-current-price'),direction:card.querySelector('[data-direction-indicator]'),arrow:card.querySelector('.segment-direction-arrow'),change:card.querySelector('.segment-direction-change'),coin:card.querySelector('[data-detail-coin]'),coinName:card.querySelector('[data-detail-coin-name]'),strike:card.querySelector('[data-detail-strike]'),status:card.querySelector('[data-detail-status]'),countdown:card.querySelector('[data-detail-countdown]'),chances:card.querySelector('.segment-chances'),summary:card.querySelector('.segment-summary'),movement:card.querySelector('[data-detail-movement]')});
    });
    renderSegmentPredictions();
    renderChances();
  }
  /** Estimate the selected interval probabilities from the current underlying observation. */ function liveChance(selected=market){const model=window.PredictModel;return model.estimateChances(selected,model.spot,liveNow(),model.volatility);}
  /** Compute a budget-constrained order quote using live direction probabilities. */ function quoteFor(selected,direction,budget,chance=liveChance(selected)){return chance?quote({...selected,up:chance.up},direction,budget,budgetAvailable()):null;}
  /** Read the ticket stake and selected side to produce the current executable demo quote. */ function currentQuote() {return quoteFor(market,side,Number($('stake').value));}
  /** Keep an open prediction pane on the latest spot without rebuilding market cards. */ function refreshOpenTicket(){
    if(!$('prediction-dialog').open||submitting)return;
    renderIntervalClock();
    renderExecutionState();
  }
  /** Render live pricing from the latest account, market, and interface state. */ function renderLivePricing(chance){
    const open=market.status==='open',q=open?quoteFor(market,side,Number($('stake').value),chance):null;
    $('up-price').textContent=open&&chance?`$C ${(chance.up/100).toFixed(2)}`:'—';
    $('down-price').textContent=open&&chance?`$C ${(chance.down/100).toFixed(2)}`:'—';
    setText($('shares-available'),money(budgetAvailable()));
    $('prediction-form')?.classList?.toggle('needs-amount',Boolean(open&&chance&&side!==null&&!q));
    $('contract-price').textContent=q?`at $C ${(q.cents/100).toFixed(2)} each`:'';
    $('contracts').textContent=q?shares(q.contracts):'—';$('cost').textContent=q?money(q.cost):'—';$('return').textContent=q?money(q.payout):'—';$('profit').textContent=q?'+'+money(q.profit):'—';
    if(open)$('ticket-note').textContent=q?'Bets close 5s before interval end · No real money':(side===null?'Choose Up or Down to predict.':'Enter at least $C 1 within your available balance.');
    return q;
  }
  /** Match the prediction panel's clock badge to the selected interval. */
  function renderIntervalClock(){
    const model=window.PredictModel,clock=$('ticket-interval-clock');
    clock.dataset.duration=String(market.minutes);
    clock.setAttribute('aria-label',`${model.durationPhrase(market.minutes)} interval`);
    $('ticket-interval-minutes').textContent=model.durationValueLabel(market.minutes);
    const unit=clock.querySelector?.('small');
    if(unit)unit.textContent=model.durationUnitLabel(market.minutes).toUpperCase();
    const bounds=Number.isFinite(market.startsAt)&&Number.isFinite(market.endsAt)?{startsAt:market.startsAt,endsAt:market.endsAt}:null;
    const progress=model.intervalProgress(market.minutes,liveNow(),bounds);
    clock.style.setProperty('--timer-progress',Number(progress.fraction||0).toFixed(4));
    clock.style.setProperty('--timer-degrees',`${Number(progress.degrees||0).toFixed(2)}deg`);
    clock.dataset.timerStatus=progress.status;
  }
  /** Render interval details from the latest account, market, and interface state. */ function renderIntervalDetails(){
    const model=window.PredictModel,queued=market.status==='queued';
    const settlement=queued?null:settlementBenchmarks(market);
    const strike=settlement?settlement.strike:market.strike,close=settlement?settlement.close:market.close;
    const result=!queued&&Number.isFinite(strike)&&Number.isFinite(close)?outcome(strike,close):null;
    $('interval-result').textContent=queued?'Upcoming interval':result?`${result==='up'?'↑ Up':'↓ Down'} settled`:'Awaiting settlement price';
    $('interval-result').style.color=queued?'var(--amber)':result==='up'?'var(--green)':result==='down'?'var(--red)':'var(--muted)';
    const facts=[['Coin',`${model.coin.name} (${model.coin.symbol})`],['Duration',model.durationPhrase(market.minutes)],['Time frame',`${market.start} – ${market.end} UTC`]];
    if(Number.isFinite(market.startsAt))facts.push(['Date',new Date(market.startsAt).toISOString().slice(0,10)]);
    if(queued){facts.push(['Starting target','Set when the interval opens']);}
    else{
      facts.push(['Closing price',Number.isFinite(close)?price(close):'Awaiting history']);
      const saved=segmentPredictions(market);
      if(saved.length){
        const settled=saved.filter(p=>p.settled_at!=null),cost=saved.reduce((sum,p)=>sum+p.cost_cents,0),paid=settled.reduce((sum,p)=>sum+p.payout_cents,0);
        facts.push(['Your committed amount',money(cost/100)],['Your bets',saved.map(p=>`${p.side==='up'?'↑ Up':'↓ Down'} · ${money(p.cost_cents/100)} · ${p.settled_at==null?'Awaiting settlement':p.outcome===p.side?'✓ Won':'✕ Lost'}`).join('; ')],['Returned so far',money(paid/100)]);
        if(settled.length===saved.length)facts.push(['Your net result',money((paid-cost)/100)]);
      }
    }
    $('interval-facts').replaceChildren(...facts.flatMap(([label,value])=>{const term=document.createElement('dt'),detail=document.createElement('dd');term.textContent=label;detail.textContent=value;return [term,detail];}));
    $('interval-message').textContent=queued?'Predictions become available when this interval opens. Up includes an unchanged price.':result?'This interval is closed. Account settlements may remain pending until the closing candle is available.':'This interval is closed. Missing candle data keeps settlement pending.';
  }
  /** Tag every placed prediction on the selected interval: green Up / red Down with credits paid and share price. */
  function renderPlacedTags(){
    const container=$('ticket-placed'),saved=segmentPredictions(market);
    container.hidden=!saved.length;
    const signature=JSON.stringify(saved.map(p=>[p.id,p.side,p.cost_cents,p.cents,p.settled_at,p.outcome]));
    if(container.dataset.signature===signature)return;
    container.dataset.signature=signature;
    container.replaceChildren(...saved.map(p=>{
      const tag=document.createElement('span'),up=p.side==='up';
      const settled=p.settled_at!=null,won=settled&&p.outcome===p.side;
      tag.className=`play-prediction-tag ${up?'up':'down'}${settled?won?' won':' lost':''}`;
      tag.setAttribute('role','listitem');
      tag.replaceChildren(`${up?'↑ UP':'↓ DOWN'} · ${Number.isFinite(p.cost_cents)?money(p.cost_cents/100):'—'} @ ${p.cents}%`);
      if(settled){
        const result=document.createElement('span');
        result.className=`prediction-result ${won?'won':'lost'}`;
        result.textContent=won?' · Won':' · Lost';
        tag.append(result);
      }
      tag.title='Credits paid and share price for this prediction';
      return tag;
    }));
  }
  /** Render ticket from the latest account, market, and interface state. */ function renderTicket() {
    renderPlacedTags();
    const nextBudgetKey=predictionKey(window.PredictModel.coin.symbol,market.id,market.startsAt);
    // A new instrument or interval requires a fresh budget, including on initial load.
    if(nextBudgetKey!==budgetMarketKey){$('stake').value='';budgetMarketKey=nextBudgetKey;}
    const open=market.status==='open',queued=market.status==='queued';
    $('ticket-heading').textContent=open?'Make a prediction':queued?'Upcoming interval':'Settlement details';
    $('prediction-popup-title').textContent=open?'Predict':queued?'Segment details':'Result';
    $('ticket-mode').textContent=open?'POINTS PREDICTION':queued?'UPCOMING':'CLOSED';
    $('ticket-mode').className='badge '+(open?'green':queued?'amber':'neutral');
    $('prediction-controls').hidden=!open;$('interval-details').hidden=open;
    $('ticket-coin-icon').src=window.PredictModel.coin.icon||'assets/coins/btc.svg';
    $('ticket-coin-icon').alt=window.PredictModel.coin.symbol;
    if(!open)renderIntervalDetails();
    $('ticket-duration').textContent=window.PredictModel.formatPlayBadge(market.minutes);
    renderIntervalClock();
    $('ticket-selected-duration').textContent=`${window.PredictModel.durationPhrase(market.minutes)} ${open?'prediction':queued?'interval':'settlement'}`;
    $('ticket-selected-range').textContent=`${market.start} – ${market.end} UTC`;
    $('ticket-status').textContent=open?'OPEN':queued?'UPCOMING':'SETTLED';
    $('ticket-status').className='badge '+(open?'green':'neutral');
    $('ticket-time').textContent=`${market.start} – ${market.end} UTC`;
    $('ticket-question').textContent=open?`${window.PredictModel.coin.name} up or down?`:window.PredictModel.coin.name;
    sideButtons.forEach(button=>{button.setAttribute('aria-pressed',String(button.dataset.side===side));button.disabled=!open;});
    const available=budgetAvailable();
    $('stake').disabled=!open;$('stake').max=available.toFixed(2);
    const stakeValue=Number($('stake').value);
    if(Number.isFinite(stakeValue)&&stakeValue>available)$('stake').value=available>0?available.toFixed(2):'';
    syncStakePresets(available,open);
    stakePresets?.querySelectorAll('[data-stake]').forEach(button=>{
      button.disabled=!open||(button.dataset.stake==='max'&&available<1);
      const amount=button.dataset.stake==='max'?available:Number(button.dataset.stake);
      const selected=Number($('stake').value)===amount;
      button.classList.toggle('selected',selected);
      button.setAttribute('aria-pressed',String(selected));
    });
    const q=currentQuote();
    $('submit-prediction').classList.toggle('bear',side==='down');
    $('submit-prediction').classList.toggle('pick-direction',side===null);
    const settlement=open||queued?null:settlementBenchmarks(market);
    const settleStrike=settlement?settlement.strike:market.strike,settleClose=settlement?settlement.close:market.close;
    $('ticket-note').textContent=!open?(queued?'Select an open market to make a prediction.':Number.isFinite(settleStrike)&&Number.isFinite(settleClose)?`Settlement: ${outcome(settleStrike,settleClose)==='up'?'Up':'Down'} at ${price(settleClose)}.`:'Waiting for market history.'):!q?(side===null?'Choose Up or Down to predict.':'Enter at least $C 1 within your available balance.'):'Bets close 5s before interval end · No real money';
    $('settlement-description').textContent=!Number.isFinite(settleStrike)&&!queued?'Waiting for a benchmark from minute history.':queued?'The starting benchmark is set when this interval opens.':`Up wins if the closing minute-candle close is at least ${price(settleStrike)}. An unchanged price resolves Up.${window.PredictModel.coin.feed==='twelvedata'?' Twelve Data oil minute close · USD/barrel.':window.PredictModel.coin.feed==='simulated'?' Simulated oil benchmark · USD/barrel.':''}`;
    $('balance').textContent='$C '+currency.format(balance());
    const placed=$('historical-points');
    if(placed){
      const placedCents=Number(account.user?.historical_points_cents)||0;
      placed.hidden=!account.user;
      placed.textContent='Placed $C '+currency.format(placedCents/100);
    }
    renderExecutionState();
  }
  let pendingSignature='';
  /** Compact remaining-time copy for the HUD active-bet chips. */ function activeBetCountdown(endsAt){
    const seconds=Math.max(0,Math.ceil(endsAt-Date.now()/1000));
    return seconds?window.PredictModel.formatRemaining(seconds*1000):'Settling';
  }
  /** Short signed price move, e.g. "↑ +0.12%". */ function moveText(movement){
    const size=Math.abs(movement.percent);
    return `${movement.direction==='up'?'↑ +':'↓ −'}${size.toFixed(size<0.1?3:2)}%`;
  }
  /** Live move since an active bet's start price; only the selected coin has a live spot. */ function activeMove(p){
    const model=window.PredictModel;
    return p.coin===model.coin.symbol&&model.feedMode!=='demo'?window.PredictSegmentCard.priceMovement(p.strike,model.spot):null;
  }
  /** Base tooltip for an active bet chip, extended with its live move when available. */ function activeTitle(p,movement){
    const base=`${p.coin} · ${window.PredictModel.formatPlayBadge(p.minutes)} · ${p.side==='up'?'Up':'Down'} · ${money(p.cost)} · ${p.start}–${p.end} UTC`;
    return movement?`${base}\nPrice ${moveText(movement)} since start (${price(p.strike)} → ${price(window.PredictModel.spot)})`:`${base}\nStart ${price(p.strike)}`;
  }
  /** Refresh each active chip's live move and tooltip. */ function renderActiveMoves(){
    pendingPositions.forEach(p=>{
      const node=document.getElementById(`hud-active-move-${p.id}`),item=document.getElementById(`hud-active-item-${p.id}`);
      if(!node||!item)return;
      const movement=activeMove(p);
      node.hidden=!movement;
      node.textContent=movement?moveText(movement):'';
      node.dataset.direction=movement?.direction||'';
      item.title=activeTitle(p,movement);
    });
  }
  /** Render pending times from the latest account, market, and interface state. */ function renderPendingTimes(){
    if(document.hidden)return;
    pendingPositions.forEach(p=>{
      const label=document.getElementById(`pending-time-${p.id}`);
      const seconds=Math.max(0,Math.ceil(p.ends_at-Date.now()/1000));
      const status=seconds?`${window.PredictModel.formatRemaining(seconds*1000)} left`:'Awaiting settlement';
      if(label)label.textContent=`${p.start}–${p.end} UTC · ${new Date(p.starts_at*1000).toISOString().slice(0,10)} · ${status}`;
      const hudTime=document.getElementById(`hud-active-time-${p.id}`);
      if(hudTime)hudTime.textContent=activeBetCountdown(p.ends_at);
    });
    renderActiveMoves();
  }
  /** Interval clock and coin icon for the top row of an Active or Last 10 chip. */
  function chipIdentity(minutes,coinSymbol){
    const row=document.createElement('span');
    row.className='hud-chip-identity';
    const model=window.PredictModel;
    const clock=document.createElement('span');
    clock.className='interval-clock hud-chip-clock';
    clock.dataset.duration=String(minutes);
    clock.setAttribute('role','img');
    clock.setAttribute('aria-label',`${model.durationPhrase?.(minutes)||`${minutes}-minute`} interval`);
    const value=document.createElement('strong');
    value.setAttribute('aria-hidden','true');
    value.textContent=model.durationValueLabel?.(minutes)??String(minutes);
    const unit=document.createElement('small');
    unit.setAttribute('aria-hidden','true');
    unit.textContent=(model.durationUnitLabel?.(minutes)||'min').toUpperCase();
    clock.append(value,unit);
    const coin=window.PredictCoins?.getCoin?.(coinSymbol);
    const icon=document.createElement('img');
    icon.className='hud-chip-coin';
    icon.alt=coin?.name||coinSymbol||'';
    icon.width=18;icon.height=18;
    const fallback=document.createElement('span');
    fallback.className='hud-chip-coin-fallback';
    fallback.textContent=coinSymbol||'';
    if(coin?.icon){
      icon.src=coin.icon;
      icon.addEventListener('error',()=>{icon.hidden=true;fallback.hidden=false;});
      fallback.hidden=true;
    }else icon.hidden=true;
    row.append(clock,icon,fallback);
    return row;
  }
  /** Paint a compact Active strip in the sticky HUD for open predictions. */ function renderActiveBets(){
    const strip=$('active-bets'),list=$('active-bets-list'),count=$('active-bets-count');
    if(!strip||!list)return;
    const pending=pendingPositions.slice().sort((a,b)=>(a.ends_at-b.ends_at)||String(a.id).localeCompare(String(b.id)));
    strip.hidden=!account.user||!pending.length;
    if(count)count.textContent=String(pending.length);
    if(strip.hidden){if(list.childNodes.length)list.replaceChildren();delete list.dataset.signature;return;}
    const visible=pending.slice(0,6);
    const signature=visible.map(p=>`${p.id}:${p.side}:${p.cost_cents}:${p.ends_at}`).join('|')+`|${pending.length}`;
    if(list.dataset.signature===signature){renderPendingTimes();return;}
    list.dataset.signature=signature;
    const nodes=visible.map(p=>{
      const row=document.createElement('li');
      const item=document.createElement('button');
      item.type='button';
      item.className=`hud-active-item ${p.side==='up'?'up':'down'}`;
      item.id=`hud-active-item-${p.id}`;
      const movement=activeMove(p);
      item.title=activeTitle(p,movement);
      item.addEventListener('click',()=>{
        window.dispatchEvent(new CustomEvent('market-interval-select',{detail:{minutes:p.minutes,startsAt:p.starts_at*1000}}));
        const detail=$('show-detail');if(detail)detail.click();
      });
      const mark=document.createElement('span');
      mark.className='hud-trend-mark';
      mark.setAttribute('aria-hidden','true');
      mark.textContent=p.side==='up'?'↑':'↓';
      const meta=document.createElement('span');
      meta.className='hud-trend-meta';
      const stake=document.createElement('small');
      stake.className='hud-active-stake';
      stake.textContent=money(p.cost);
      const time=document.createElement('small');
      time.id=`hud-active-time-${p.id}`;
      time.textContent=activeBetCountdown(p.ends_at);
      const move=document.createElement('small');
      move.id=`hud-active-move-${p.id}`;
      move.className='hud-trend-move';
      move.hidden=!movement;
      move.textContent=movement?moveText(movement):'';
      move.dataset.direction=movement?.direction||'';
      meta.append(chipIdentity(p.minutes,p.coin),stake,move,time);
      const sr=document.createElement('span');
      sr.className='sr-only';
      sr.textContent=`Active ${p.side==='up'?'Up':'Down'} ${p.coin} ${window.PredictModel.formatPlayBadge(p.minutes)} ${money(p.cost)}`;
      item.append(mark,meta,sr);row.append(item);return row;
    });
    if(pending.length>visible.length){
      const more=document.createElement('li');
      more.className='hud-trend-item';
      more.style.setProperty('--trend-color','var(--amber)');
      more.title=`${pending.length-visible.length} more active predictions in portfolio`;
      const mark=document.createElement('span');mark.className='hud-trend-mark';mark.setAttribute('aria-hidden','true');mark.textContent='+';
      const meta=document.createElement('span');meta.className='hud-trend-meta';
      const label=document.createElement('strong');label.textContent=`+${pending.length-visible.length}`;
      const hint=document.createElement('small');hint.textContent='more';
      meta.append(label,hint);more.append(mark,meta);nodes.push(more);
    }
    list.replaceChildren(...nodes);
  }
  /** Render positions from the latest account, market, and interface state. */ function renderPositions() {
    const pending=pendingPositions;
    const signature=JSON.stringify([!!account.user,pending.map(p=>p.id)]);
    if(signature===pendingSignature){renderPendingTimes();return;}pendingSignature=signature;
    $('position-count').textContent=pending.length;
    $('positions-list').classList.toggle('positions-list-empty',!pending.length);
    if(!pending.length){$('positions-list').textContent=account.user?'No pending predictions. Settled results are in your portfolio.':'Log in to track pending predictions and results.';return;}
    $('positions-list').replaceChildren(...pending.map(p=>{
      const row=document.createElement('div');row.className='position-row';
      const detail=document.createElement('div'),title=document.createElement('strong'),time=document.createElement('small');
      title.textContent=`${p.side==='up'?'↗ Up':'↘ Down'} · ${p.coin} · ${window.PredictModel.formatPlayBadge(p.minutes)}`;title.style.color=p.side==='up'?'var(--green)':'var(--red)';
      time.id=`pending-time-${p.id}`;detail.append(title,time);
      const values=document.createElement('div'),cost=document.createElement('strong'),contracts=document.createElement('small');cost.textContent=money(p.cost);contracts.textContent=`${shares(p.contracts)} shares · ${money(Math.ceil(p.cost_cents*100/p.cents)/100)} if correct`;values.append(cost,contracts);row.append(detail,values);return row;
    }));
    renderPendingTimes();
  }
  $('market-grid').addEventListener('click',event=>{
    const button=event.target.closest('[data-market]');if(!button)return;
    const direction=event.target.closest('[data-predict-side]')?.dataset?.predictSide;
    market=markets.find(m=>m.id===button.dataset.market);if(!market)return;
    side=market.status==='open'&&['up','down'].includes(direction)?direction:null;
    $('market-grid').dataset.selection=`${market.id}:${market.startsAt}`;
    marketElements.forEach(({card},id)=>{const selected=id===market.id;card.classList.toggle('selected',selected);});
    window.dispatchEvent(new CustomEvent('market-interval-select',{detail:{minutes:market.minutes,startsAt:market.startsAt}}));
    // Open the pane before ticket paint so a render fault cannot swallow Up/Down/Predict.
    if(event.target.closest('[data-segment-action]')&&!$('prediction-dialog').open)$('prediction-dialog').showModal();
    renderTicket();
  });
  let directionHintTimer;
  /** Highlight chosen direction controls consistently across interval cards. */ function highlightDirections(){
    clearTimeout(directionHintTimer);
    sideButtons.forEach(button=>button.classList.remove('direction-hint'));
    void sideButtons[0].offsetWidth;
    sideButtons.forEach(button=>button.classList.add('direction-hint'));
    sideButtons[0].scrollIntoView({block:'center',behavior:'auto'});
    sideButtons[0].focus({preventScroll:true});
    directionHintTimer=setTimeout(()=>sideButtons.forEach(button=>button.classList.remove('direction-hint')),1100);
  }
  sideButtons.forEach(button=>button.addEventListener('click',()=>{side=button.dataset.side;sideButtons.forEach(item=>item.classList.remove('direction-hint'));renderTicket();}));
  stakePresets?.addEventListener('click',event=>{
    const button=event.target.closest('[data-stake]');
    if(!button||button.disabled)return;
    $('stake').value=button.dataset.stake==='max'?budgetAvailable().toFixed(2):button.dataset.stake;
    renderTicket();
  });
  $('stake').addEventListener('input',renderTicket);
  ['rules-open','rules-inline'].forEach(id=>$(id).addEventListener('click',()=>{
    document.querySelector('details.terminal-menu')?.removeAttribute('open');
    $('rules-dialog').showModal();
  }));
  document.querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',()=>$(button.dataset.close).close()));
  $('prediction-form').addEventListener('submit',async event=>{
    event.preventDefault();if(submitting)return;
    if(side===null){highlightDirections();notify('Choose Up or Down to predict.');return;}
    if(!account.user){location.href='login.html';return;}
    if(!health().ready){notify(health().reason);return;}
    if(pastCutoff(market)){notify('Betting closed · final 5 seconds');renderExecutionState();return;}
    const q=currentQuote();if(!q)return;
    const order={mode:'contest',requestId:crypto.randomUUID(),startsAt:market.startsAt,endsAt:market.endsAt,coin:window.PredictModel.coin.symbol,marketId:market.id,start:market.start,end:market.end,minutes:market.minutes,strike:market.strike,hour:window.PredictModel.hour,side,budget:Number($('stake').value),...q};
    const button=$('submit-prediction');submitting=true;button.disabled=true;button.textContent='Saving prediction…';$('prediction-error').textContent='';
    try{await account.place(order);side=null;$('stake').value='';$('prediction-dialog').close();notify('Prediction saved to your contest history.');}
    catch(error){$('prediction-error').textContent=error.message;notify(error.message);}
    finally{submitting=false;renderTicket();}
  });
  /** Show a winner badge only for the caller's finalized first-place result. */ function renderLastHourScore(){
    const previous=account.lastHourContest;
    $('last-hour-winner').hidden=!(account.user&&previous?.state==='final'&&previous.rank===1);
    if(previous){
      const start=new Date(previous.starts_at*1000),end=new Date(previous.ends_at*1000);
      $('last-hour-range').textContent=`${start.toISOString().slice(0,10)} · ${start.toISOString().slice(11,16)}–${end.toISOString().slice(11,16)} GMT`;
      const score=previous.score_cents/100;
      $('last-hour-score').textContent=previous.state==='no_entries'?'—':`${score>0?'+':score<0?'-':''}$C ${Math.abs(score).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
      $('last-hour-score').style.color=previous.state==='no_entries'?'var(--muted)':score<0?'var(--red)':score>0?'var(--green)':'var(--text)';
      $('last-hour-state').textContent=previous.state==='no_entries'?'No contest entries':previous.state==='final'?`Final · ${previous.rank===1?'Winner':'Rank '+previous.rank}`:`Provisional · awaiting settlement${previous.pending?' · '+previous.pending+' pending':''}`;
    }else{
      $('last-hour-range').textContent='—';$('last-hour-score').textContent='—';$('last-hour-state').textContent=account.user?'Loading results…':'Log in to see your score';
    }
  }
  /** Detail rows for a Last 10 chip tooltip. */ function lastTenDetails(row){
    const stake=Number.isFinite(row.costCents)?row.costCents/100:NaN;
    const shares=Number.isFinite(row.costCents)&&row.cents>0?row.costCents/row.cents:NaN;
    const movement=window.PredictSegmentCard?.priceMovement?.(row.strike,row.close);
    const startDate=Number.isFinite(row.startsAt)?new Date(row.startsAt*1000).toISOString().slice(0,10):null;
    const endDate=Number.isFinite(row.endsAt)?new Date(row.endsAt*1000).toISOString().slice(0,10):null;
    const dateLabel=!startDate?'—':!endDate||startDate===endDate?`${startDate} UTC`:`${startDate} – ${endDate} UTC`;
    const windowLabel=Number.isFinite(row.startsAt)&&Number.isFinite(row.endsAt)?`${new Date(row.startsAt*1000).toISOString().slice(11,16)}–${new Date(row.endsAt*1000).toISOString().slice(11,16)} UTC`:'—';
    const placed=Number.isFinite(row.createdAt)?`${new Date(row.createdAt*1000).toISOString().slice(0,10)} · ${new Date(row.createdAt*1000).toISOString().slice(11,19)} UTC`:'—';
    return [
      [`${row.coin} · ${row.interval}`,row.won?'Won':'Lost'],
      ['Date',dateLabel],
      ['Side',row.side==='up'?'↑ Up':'↓ Down'],
      ['Stake',Number.isFinite(stake)?money(stake):'—'],
      ['Share price',Number.isFinite(row.cents)?`${row.cents}% · ${money(row.cents/100)}`:'—'],
      ['Shares',Number.isFinite(shares)?currency.format(shares):'—'],
      ['Start',price(row.strike)],
      ['Close',price(row.close)],
      ['Move',movement?moveText(movement):'—'],
      ['Returned',Number.isFinite(row.payoutCents)?money(row.payoutCents/100):'—'],
      ['Profit',row.amount],
      ['Window',windowLabel],
      ['Placed',placed],
    ];
  }
  /** Floating details card so the Last 10 tooltip is not clipped by the chip row. */ function trendTooltip(){
    let tip=document.getElementById('hud-trend-tooltip');
    if(tip)return tip;
    tip=document.createElement('div');
    tip.id='hud-trend-tooltip';
    tip.className='hud-trend-tooltip';
    tip.setAttribute('role','tooltip');
    tip.hidden=true;
    document.body.append(tip);
    return tip;
  }
  /** Place the Last 10 details card above the chip, or below it when the top edge is tight. */ function showTrendTooltip(anchor,rows){
    const tip=trendTooltip();
    tip.replaceChildren(...rows.map(([key,value])=>{
      const line=document.createElement('span'),name=document.createElement('span'),detail=document.createElement('b');
      line.className='hud-trend-tip-row';
      name.textContent=key;detail.textContent=value;
      line.append(name,detail);
      return line;
    }));
    tip.hidden=false;
    const rect=anchor.getBoundingClientRect();
    const width=tip.offsetWidth||240,height=tip.offsetHeight||220;
    const left=Math.min(Math.max(8,rect.left),Math.max(8,window.innerWidth-width-8));
    let top=rect.top-height-8;
    if(top<8)top=Math.min(rect.bottom+8,window.innerHeight-height-8);
    tip.style.left=`${Math.round(left)}px`;
    tip.style.top=`${Math.round(top)}px`;
  }
  /** Hide the Last 10 details card. */ function hideTrendTooltip(){
    const tip=document.getElementById('hud-trend-tooltip');
    if(tip)tip.hidden=true;
  }
  /** Paint the last ten settled chips and the fifty-result win/loss dots beneath them. */ function renderPredictionTrend(){
    const strip=$('prediction-trend'),list=$('prediction-trend-list'),dots=$('prediction-history-dots');
    if(!strip||!list)return;
    const history=window.PredictModel.recentPredictionTrend(account.user?account.predictions:[],{limit:50});
    const rows=history.slice(0,10);
    strip.hidden=!account.user||!history.length;
    if(strip.hidden){if(list.childNodes.length)list.replaceChildren();if(dots?.childNodes.length)dots.replaceChildren();return;}
    const signature=history.map(row=>`${row.id}:${row.netCents}`).join('|');
    if(!list.dataset.tipScroll){list.dataset.tipScroll='1';list.addEventListener('scroll',hideTrendTooltip,{passive:true});}
    if(list.dataset.signature===signature)return;
    list.dataset.signature=signature;
    hideTrendTooltip();
    list.replaceChildren(...rows.map(row=>{
      const item=document.createElement('li');
      item.className=`hud-trend-item ${row.won?'win':'loss'}`;
      item.tabIndex=0;
      const details=lastTenDetails(row);
      item.setAttribute('aria-label',details.map(([key,value])=>`${key}: ${value}`).join(', '));
      const movement=window.PredictSegmentCard.priceMovement(row.strike,row.close);
      item.addEventListener('mouseenter',()=>showTrendTooltip(item,details));
      item.addEventListener('focus',()=>showTrendTooltip(item,details));
      item.addEventListener('mouseleave',hideTrendTooltip);
      item.addEventListener('blur',hideTrendTooltip);
      const mark=document.createElement('span');
      mark.className='hud-trend-mark';
      mark.setAttribute('aria-hidden','true');
      mark.textContent=row.won?'▲':'▼';
      const meta=document.createElement('span');
      meta.className='hud-trend-meta';
      const amount=document.createElement('small');
      amount.textContent=row.amount;
      meta.append(chipIdentity(row.minutes,row.coin),amount);
      if(movement){
        const move=document.createElement('small');
        move.className='hud-trend-move';
        move.dataset.direction=movement.direction;
        move.textContent=moveText(movement);
        meta.append(move);
      }
      const sr=document.createElement('span');
      sr.className='sr-only';
      sr.textContent=`${row.won?'Win':'Loss'} ${row.coin} ${row.interval} ${row.amount}`;
      item.append(mark,meta,sr);
      return item;
    }));
    if(!dots)return;
    dots.replaceChildren(...history.slice().reverse().map(row=>{
      const item=document.createElement('li');
      const dot=document.createElement('span');
      dot.className=`hud-history-dot ${row.won?'win':'loss'}`;
      dot.title=`${row.won?'Win':'Loss'} · ${row.coin} · ${row.interval} · ${row.amount}`;
      dot.setAttribute('role','img');
      dot.setAttribute('aria-label',dot.title);
      item.append(dot);
      return item;
    }));
  }
  /** Render account from the latest account, market, and interface state. */ function renderAccount(){
    const positions=account.user?account.predictions.filter(p=>p.mode==='contest').map(p=>({...p,marketId:p.market_id,minutes:Number(p.market_id.split('-')[0]),start:new Date(p.starts_at*1000).toISOString().slice(11,16),end:new Date(p.ends_at*1000).toISOString().slice(11,16),cost:p.cost_cents/100})):[];
    pendingPositions=positions.filter(p=>p.settled_at==null);
    predictionIndex.clear();
    positions.forEach(p=>{const key=predictionKey(p.coin,p.marketId,p.starts_at*1000);if(!predictionIndex.has(key))predictionIndex.set(key,[]);predictionIndex.get(key).push(p);});
    renderLastHourScore();
    renderActiveBets();
    renderPredictionTrend();
    $('positions-storage').textContent=account.user?'Live orders only':'Log in to save predictions';
    renderSegmentPredictions();renderPositions();renderTicket();
  }
  window.addEventListener('account-update',()=>{if(account.error)notify(account.error);});
  window.addEventListener('account-update',renderAccount);
  window.addEventListener('market-overview',()=>{delete $('market-grid').dataset.selection;renderMarkets();});
  window.addEventListener('market-duration-change',event=>{
    if(Number.isFinite(event.detail?.startsAt))return;
    delete $('market-grid').dataset.selection;
    marketElements.forEach(({card})=>card.classList.remove('selected'));
  });
  window.addEventListener('detail-market-active',event=>{
    const next=event.detail?.market;
    if(!next||!Number.isFinite(next.startsAt)||!next.id)return;
    market=next;
    renderTicket();
  });

  $('market-grid').addEventListener('click',event=>{
    const detail=event.target.closest('[data-tier-detail]');
    if(detail){window.dispatchEvent(new CustomEvent('market-interval-select',{detail:{minutes:Number(detail.dataset.tierDetail)}}));return;}
    const now=event.target.closest('[data-tier-now]');
    if(now){
      const tier=now.closest('.tier'),row=tier.querySelector('.tier-cards'),active=row.querySelector('.market-card.open');
      const timeline=$('hour-overview');
      const gutter=tier.querySelector('.tier-label').offsetWidth;
      if(active)timeline.scrollTo({left:Math.max(0,active.getBoundingClientRect().left-timeline.getBoundingClientRect().left+timeline.scrollLeft-gutter-12),behavior:'smooth'});
    }
  });
  window.addEventListener('detail-predict',event=>{
    const inspected=event.detail.market;
    const selected=markets.find(m=>m.id===event.detail.id&&m.startsAt===event.detail.startsAt)||
      (inspected&&inspected.id===event.detail.id&&inspected.startsAt===event.detail.startsAt?inspected:null);
    if(!selected)return;
    market=selected;side=selected.status==='open'&&['up','down'].includes(event.detail.side)?event.detail.side:null;
    marketElements.forEach(({card},id)=>card.classList.toggle('selected',id===market.id));
    // Open first so Interval Up/Down/Predict still surface the pane if ticket paint throws.
    if(!$('prediction-dialog').open)$('prediction-dialog').showModal();
    renderTicket();
  });
  window.addEventListener('coin-change',()=>{delete $('market-grid').dataset.selection;$('prediction-dialog').close();initialMarketChosen=false;side=null;marketsStructureKey='';renderMarkets(true);renderTicket();});
  window.addEventListener('btc-market-update',()=>{if(!initialMarketChosen){const active=markets.find(m=>m.minutes===15&&m.status==='open'&&Number.isFinite(m.strike));if(active){market=active;initialMarketChosen=true;}}renderMarkets();renderTicket();});
  window.addEventListener('btc-chances-update',()=>{renderChances();renderTicket();});
  window.addEventListener('btc-ticket-quote',refreshOpenTicket);
  setInterval(renderPendingTimes,1000);
  renderMarkets(true);renderAccount();
})();
