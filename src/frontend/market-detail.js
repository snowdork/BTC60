/** @module market-detail
 * Render and navigate a single play using exact minute history for its time range.
 */
(() => {
  'use strict';
  const model=window.PredictModel,elements=new Map();
  const /** Find and retain a stable workspace element, separate from replaceable card fields. */ $=id=>{if(!elements.has(id))elements.set(id,document.getElementById(id));return elements.get(id);};
  /** Write a DOM property only when the displayed value changes. */
  function set(node,key,value){if(node[key]!==value)node[key]=value;}
  /** Write an SVG or image attribute only when its serialized value changes. */
  function attribute(node,name,value){const text=String(value);if(node.getAttribute(name)!==text)node.setAttribute(name,text);}
  const /** Format an available instrument price or a missing-data placeholder. */ price=value=>Number.isFinite(value)?window.PredictCoins.formatPrice(value,model.coin.symbol):'—';
  const creditFormatter=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const movementFormatter=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:4});
  const CLOSING_URGENCY_MS=30000;
  let minutes=15,visible=true,durationSelected=true,lastSignature='',intervals=[],selectedStart=null;
  const historyCache=new Map();
  let sourceCandles=null,extraCandles=null,mergedCandles=[];
  let cardFields=new WeakMap();
  let predictionSource=null,predictionUser=null;
  let plotSamples=[],plotRange=null,hoverKey='';
  const predictionIndex=new Map();
  const /** Identify saved orders by their coin, market and exact absolute boundaries. */ predictionKey=(coin,id,start,end)=>`${coin}:${id}:${start}:${end}`;
  const /** Format a UTC clock label for chart hover readouts. */ clock=t=>new Date(t).toISOString().slice(11,19);
  /** Hide the hover crosshair and price readout. */
  function clearHover(){
    attribute($('play-hover-x'),'visibility','hidden');
    attribute($('play-hover-tip'),'visibility','hidden');
    set($('play-chart-tooltip'),'hidden',true);
  }
  /** Reuse the merged history until either source is replaced. */
  function playCandles(cached){
    const source=model.candles,extra=cached?.rows;
    if(source!==sourceCandles||extra!==extraCandles){
      sourceCandles=source;extraCandles=extra;
      mergedCandles=extra?.length?[...new Map([...(source||[]),...extra].map(c=>[c[0],c])).values()]:source||[];
    }
    return mergedCandles;
  }
  /** Resolve card fields once per markup build, keeping live ticks free of repeated selectors. */
  function field(card,name){
    if(!cardFields.has(card))cardFields.set(card,new Map());
    const fields=cardFields.get(card);
    if(!fields.has(name))fields.set(name,card.querySelector(`[data-detail-${name}]`));
    return fields.get(name);
  }
  let historyRequest=null,tickRequest=null;
  /** Keep the prediction index aligned with the latest signed-in account snapshot. */
  function syncPredictionIndex(){
    const account=window.Predict60Account;
    if(predictionSource===account?.predictions&&predictionUser===account?.user)return;
    predictionSource=account?.predictions;predictionUser=account?.user;predictionIndex.clear();
    for(const p of predictionUser?predictionSource||[]:[]){
      if(p.mode!=='contest')continue;
      const key=predictionKey(p.coin,p.market_id,p.starts_at*1000,p.ends_at*1000);
      if(!predictionIndex.has(key))predictionIndex.set(key,[]);
      predictionIndex.get(key).push(p);
    }
  }
  /** Return contest predictions for this exact coin and interval. */
  function predictionsFor(selected){
    const account=window.Predict60Account;
    syncPredictionIndex();
    return account?.user&&model.feedMode!=='demo'?predictionIndex.get(
      predictionKey(model.coin.symbol,selected.id,selected.startsAt,selected.endsAt))||[]:[];
  }
  /** Prefer frozen settlement strike/close so the card cannot disagree with Won/Lost. */
  function settlementBenchmarks(selected){
    const settled=predictionsFor(selected).find(p=>p.settled_at!=null&&Number.isFinite(p.strike)&&Number.isFinite(p.close_price));
    return settled?{strike:settled.strike,close:settled.close_price}:null;
  }
  /** Show the saved bet amount and execution percentage for this exact coin and interval. */
  function renderPredictionTags(selected,container){
    const saved=predictionsFor(selected);
    const signature=JSON.stringify(saved.map(p=>[p.id,p.side,p.cost_cents,p.cents,p.settled_at,p.outcome]));
    set(container,'hidden',!saved.length);
    if(container.dataset.signature===signature)return;
    container.dataset.signature=signature;
    container.replaceChildren(...saved.map(p=>{
      const tag=document.createElement('span');
      const up=p.side==='up',settled=p.settled_at!=null,won=settled&&p.outcome===p.side;
      const direction=up?'↑ Up':'↓ Down';
      const amount=Number.isFinite(p.cost_cents)?creditFormatter.format(p.cost_cents/100):'—';
      tag.className=`play-prediction-tag ${up?'up':'down'}${settled?won?' won':' lost':''}`;
      tag.replaceChildren(`${direction} · $C ${amount} @ ${p.cents}%`);
      if(settled){
        const result=document.createElement('span');
        result.className=`prediction-result ${won?'won':'lost'}`;
        result.textContent=won?' · Won':' · Lost';
        tag.append(result);
      }
      tag.title='Saved bet amount and execution percentage';
      return tag;
    }));
  }
  /** Signed dollar and percent distance from the opening settlement benchmark. */
  function vsBenchmark(strike,current){
    const movement=window.PredictSegmentCard.priceMovement(strike,current);
    if(!movement||!Number.isFinite(strike)||!Number.isFinite(current))return null;
    const delta=current-strike;
    const money=`${delta>=0?'+':'−'}${price(Math.abs(delta))}`;
    const percent=`${movement.percent>=0?'+':'−'}${movementFormatter.format(Math.abs(movement.percent))}%`;
    return {text:`${money} · ${percent}`,direction:movement.direction,label:`Live price ${money} (${percent}) versus starting benchmark`};
  }
  /** Hover detail rows for one saved prediction. */
  function betDetails(p){
    const /** Format a credit amount or a missing-data placeholder. */ credits=value=>Number.isFinite(value)?`$C ${creditFormatter.format(value)}`:'—';
    const stake=Number.isFinite(p.cost_cents)?p.cost_cents/100:NaN;
    const shares=Number.isFinite(p.cost_cents)&&p.cents>0?p.cost_cents/p.cents:NaN;
    const placed=Number.isFinite(p.created_at)?new Date(p.created_at*1000).toISOString().slice(11,19)+' UTC':'—';
    const rows=[
      ['Prediction',p.side==='up'?'↑ Up':'↓ Down'],
      ['Stake',credits(stake)],
      ['Share price',Number.isFinite(p.cents)?`${p.cents}% · $C ${(p.cents/100).toFixed(2)}`:'—'],
      ['Shares',Number.isFinite(shares)?creditFormatter.format(shares):'—'],
      ['Pays if correct',Number.isFinite(shares)?`${credits(shares)} · +${creditFormatter.format(shares-stake)}`:'—'],
      ['Start price',price(p.strike)],
      ['Placed',placed]
    ];
    if(p.settled_at!=null){
      const won=p.outcome===p.side;
      rows.splice(1,0,['Result',won?'Won':'Lost']);
      if(Number.isFinite(p.close_price))rows.push(['Close',price(p.close_price)]);
      if(Number.isFinite(p.payout_cents))rows.push(['Returned',credits(p.payout_cents/100)]);
    }
    return rows;
  }
  /** One HUD tag per prediction on this exact interval. Settled tags outline Won or Lost. */
  function renderYourBets(selected,container){
    const saved=predictionsFor(selected);
    set(container,'hidden',!saved.length);
    const signature=JSON.stringify(saved.map(p=>[p.id,p.side,p.cost_cents,p.cents,p.strike,p.created_at,p.settled_at,p.outcome,p.payout_cents,p.close_price]));
    if(container.dataset.signature!==signature){
      container.dataset.signature=signature;
      container.replaceChildren(...saved.map(p=>{
        const up=p.side==='up',settled=p.settled_at!=null,won=settled&&p.outcome===p.side,details=betDetails(p);
        const amount=Number.isFinite(p.cost_cents)?creditFormatter.format(p.cost_cents/100):'—';
        const tag=document.createElement('span'),label=document.createElement('span'),tip=document.createElement('span');
        tag.className=`play-bet-tag ${up?'up':'down'}${settled?won?' won':' lost':''}`;
        tag.setAttribute('role','listitem');
        tag.setAttribute('tabindex','0');
        tag.setAttribute('aria-label',details.map(([key,value])=>`${key}: ${value}`).join(', '));
        label.className='play-bet-label';
        label.replaceChildren(`${up?'↑ Up':'↓ Down'} · ${amount} @ ${Number.isFinite(p.cents)?p.cents:'—'}%`);
        if(settled){
          const result=document.createElement('span');
          result.className=`prediction-result ${won?'won':'lost'}`;
          result.textContent=won?' · Won':' · Lost';
          label.append(result);
        }
        tip.className='play-bet-tip';
        tip.setAttribute('aria-hidden','true');
        tip.replaceChildren(...details.map(([key,value])=>{
          const row=document.createElement('span'),name=document.createElement('span'),detail=document.createElement('b');
          row.className='play-bet-tip-row';
          name.textContent=key;detail.textContent=value;
          row.replaceChildren(name,detail);
          return row;
        }));
        tag.replaceChildren(label,tip);
        return tag;
      }));
    }
    const pending=saved.filter(p=>p.settled_at==null),sides=new Set(pending.map(p=>p.side));
    return sides.size===1?pending[0].side:'';
  }
  /** Closing urgency for the live interval: amber in the last 30s, locked in the final 5s. */
  function intervalUrgency(selected,now){
    if(selected.status!=='open'||!Number.isFinite(selected.endsAt))return '';
    const remaining=selected.endsAt-now;
    if(remaining<=model.BETTING_CUTOFF_MS)return 'locked';
    if(remaining<=CLOSING_URGENCY_MS)return 'closing';
    return '';
  }
  const /** Identify history by instrument and absolute interval, including across day boundaries. */ historyKey=m=>`${model.coin.symbol}:${model.coin.product}:${m.startsAt}:${m.endsAt}`;
  /** Cancel superseded candle requests without allowing late responses to redraw another play. */
  function cancelHistory(){
    if(!historyRequest)return;
    historyRequest.controller.abort();clearTimeout(historyRequest.timeout);historyRequest=null;
  }
  /** Cancel superseded trade-trail requests for short Interval densification. */
  function cancelTickHistory(){
    if(!tickRequest)return;
    tickRequest.controller.abort();clearTimeout(tickRequest.timeout);tickRequest=null;
  }
  /** Drop in-flight candle and trade-trail loads together when the selected play changes. */
  function cancelRangeLoads(){
    cancelHistory();
    cancelTickHistory();
  }
  /** Fetch missing candles for the selected play while keeping live quotes and orders on the live feed. */
  function ensureHistory(m,rows){
    if(m.status==='queued'||model.feedMode==='demo'||typeof model.loadMinuteHistory!=='function')return;
    const key=historyKey(m),cached=historyCache.get(key),now=Date.now();
    if(historyRequest?.key===key||cached?.retryAt>now)return;
    const end=Math.min(m.endsAt,Math.floor(model.now/60000)*60000);
    const timestamps=new Set(rows.filter(c=>Array.isArray(c)&&c.slice(0,5).every(Number.isFinite)).map(c=>c[0]*1000));
    let missing=false;
    for(let t=m.startsAt-60000;t<end;t+=60000){if(!timestamps.has(t)){missing=true;break;}}
    if(!missing)return;
    // Initial history already has a request; browsing another interval needs its own range.
    if(selectedStart===null&&model.historyStatus==='loading')return;
    cancelHistory();
    const controller=new AbortController(),request={key,controller};
    historyRequest=request;
    request.timeout=setTimeout(()=>controller.abort(),20000);
    model.loadMinuteHistory(m.startsAt-60000,end,{signal:controller.signal}).then(data=>{
      if(historyRequest!==request||controller.signal.aborted)return;
      if(!Array.isArray(data))throw Error('Invalid minute history');
      const previous=historyCache.get(key)||{};
      historyCache.set(key,{...previous,rows:data,retryAt:Date.now()+30000,error:false});
      if(historyCache.size>24)historyCache.delete(historyCache.keys().next().value);
    }).catch(()=>{
      if(historyRequest===request){
        const previous=historyCache.get(key)||cached||{};
        historyCache.set(key,{...previous,rows:previous.rows||[],error:true,retryAt:Date.now()+15000});
      }
    }).finally(()=>{
      clearTimeout(request.timeout);
      if(historyRequest!==request)return;
      historyRequest=null;render();
    });
  }
  /** Load 5s/10s trade buckets for short Interval plots; leave long plays on minute candles. */
  function ensureFineTrail(m){
    if(m.status==='queued'||model.feedMode==='demo'||typeof model.loadTradeTicks!=='function')return;
    if(model.isLongPlay(m.minutes)||m.minutes>60)return;
    if(['simulated','twelvedata','oilpriceapi'].includes(model.coin?.feed))return;
    const stepMs=model.fineTrailStep(m.minutes);
    if(!stepMs)return;
    const key=historyKey(m),cached=historyCache.get(key),now=Date.now();
    if(tickRequest?.key===key||cached?.ticksRetryAt>now)return;
    const end=Math.min(m.endsAt,now);
    if(!(end>m.startsAt))return;
    const ticks=cached?.ticks;
    if(Array.isArray(ticks)&&ticks.length){
      const last=ticks[ticks.length-1]?.t;
      if(m.status!=='open'||(Number.isFinite(last)&&last>=end-stepMs*2))return;
    }
    cancelTickHistory();
    const controller=new AbortController(),request={key,controller};
    tickRequest=request;
    request.timeout=setTimeout(()=>controller.abort(),25000);
    model.loadTradeTicks(m.startsAt,end,{signal:controller.signal,stepMs}).then(data=>{
      if(tickRequest!==request||controller.signal.aborted)return;
      if(!Array.isArray(data))throw Error('Invalid trade trail');
      const previous=historyCache.get(key)||{};
      historyCache.set(key,{
        ...previous,
        ticks:data,
        ticksError:false,
        ticksRetryAt:Date.now()+(m.status==='open'?10000:60000),
      });
      if(historyCache.size>24)historyCache.delete(historyCache.keys().next().value);
    }).catch(()=>{
      if(tickRequest===request){
        const previous=historyCache.get(key)||cached||{};
        historyCache.set(key,{
          ...previous,
          ticks:previous.ticks||[],
          ticksError:true,
          ticksRetryAt:Date.now()+15000,
        });
      }
    }).finally(()=>{
      clearTimeout(request.timeout);
      if(tickRequest!==request)return;
      tickRequest=null;render();
    });
  }
  /** Switch between the hourly overview and the selected play. */
  function showDetail(next){
    visible=next;$('market-detail').hidden=!next;$('hour-overview').hidden=next;
    $('show-detail').setAttribute('aria-pressed',String(next));$('show-overview').setAttribute('aria-pressed',String(!next));
    durationSelected=next;
    if(!next)selectedStart=null;
    renderDurationSelection();
    if(next)render(true);
    else window.dispatchEvent(new Event('market-overview'));
  }
  /** Highlight only an explicit interval choice while keeping Hour as the full-hour context. */
  function renderDurationSelection(){
    $('market-detail').dataset.duration=String(minutes);
    $('hour-overview').dataset.duration=String(durationSelected?minutes:60);
    document.querySelectorAll('[data-detail-duration]').forEach(button=>button.setAttribute('aria-pressed',String(durationSelected&&Number(button.dataset.detailDuration)===minutes)));
    const longLocked=durationSelected&&model.isLongPlay(minutes);
    set($('show-overview'),'disabled',longLocked);
    attribute($('show-overview'),'aria-disabled',String(longLocked));
    attribute($('show-overview'),'title',longLocked?'Long plays stay on Interval view':'Full hour view');
  }
  const timerStyleCache=new WeakMap();
  /** Percent-complete copy for accessible timer labels (not shown on the dial face). */
  function timerPercentLabel(progress){
    const percent=Math.max(0,Math.min(100,Math.round((Number(progress?.fraction)||0)*100)));
    return `${percent}%`;
  }
  /** Apply each dial's own completed arc and progress hand from that interval's remaining window. */
  function setTimerStyle(node,progress){
    const progressValue=Number(progress?.fraction||0).toFixed(4);
    const degreesValue=`${Number(progress?.degrees||0).toFixed(2)}deg`;
    const previous=timerStyleCache.get(node);
    if(previous?.progress===progressValue&&previous?.degrees===degreesValue)return;
    timerStyleCache.set(node,{progress:progressValue,degrees:degreesValue});
    node.style.setProperty('--timer-progress',progressValue);
    node.style.setProperty('--timer-degrees',degreesValue);
  }
  /** Paint per-interval progress hands and completed highlights on every duration chip and selected clock. */
  function renderDurationTimers(selected=null){
    const now=model.feedMode==='demo'?model.now:Math.max(Number(model.now)||0,Date.now());
    document.querySelectorAll('[data-detail-duration]').forEach(button=>{
      const mins=Number(button.dataset.detailDuration);
      if(!model.isPlayDuration(mins))return;
      const progress=model.intervalProgress(mins,now);
      const percent=timerPercentLabel(progress);
      const label=progress.status==='open'
        ?`${model.durationPhrase(mins)} play · ${percent} complete · ${model.formatRemaining(progress.remainingMs)} remaining`
        :progress.status==='settled'
          ?`${model.durationPhrase(mins)} play · 100% complete`
          :`${model.durationPhrase(mins)} play · waiting to open`;
      setTimerStyle(button,progress);
      set(button.dataset,'timerStatus',progress.status);
      attribute(button,'title',label);
      attribute(button,'aria-label',label);
    });
    const clock=$('play-interval-clock');
    if(!clock)return;
    const bounds=selected&&Number.isFinite(selected.startsAt)&&Number.isFinite(selected.endsAt)
      ?{startsAt:selected.startsAt,endsAt:selected.endsAt}
      :null;
    const play=model.intervalProgress(minutes,now,bounds);
    setTimerStyle(clock,play);
    set(clock.dataset,'timerStatus',play.status);
  }
  /** Select an interval without changing the active chart view; long plays stay Interval-only. */
  function selectInterval(nextMinutes,startsAt=null){
    if(!model.isPlayDuration(nextMinutes))return;
    minutes=nextMinutes;selectedStart=Number.isFinite(startsAt)?startsAt:null;durationSelected=true;
    if(model.isLongPlay(nextMinutes)&&!visible){showDetail(true);return;}
    renderDurationSelection();
    if(visible)render(true);
    else window.dispatchEvent(new CustomEvent('market-duration-change',{detail:{startsAt:selectedStart}}));
  }
  /** Update prices and plots without replacing controls on every live tick. */
  function render(force=false){
    if(!Number.isFinite(model.displayHour)||!Number.isFinite(model.now)){
      renderDurationTimers();
      return;
    }
    if(!visible){
      renderDurationTimers();
      return;
    }
    const now=model.feedMode==='demo'?model.now:Math.max(model.now,Date.now());
    const anchor=selectedStart??(model.isHistorical?model.displayHour+3599999:now);
    const startsAt=Math.floor(anchor/(minutes*60000))*minutes*60000;
    const bounds={startsAt,endsAt:startsAt+minutes*60000};
    const key=historyKey(bounds),cached=historyCache.get(key);
    const candles=playCandles(cached);
    let selected=model.adjacentMarkets(minutes,anchor,now,candles)[1];
    if((historyRequest&&historyRequest.key!==key)||(tickRequest&&tickRequest.key!==key))cancelRangeLoads();
    ensureHistory(selected,candles);
    ensureFineTrail(selected);
    renderDurationTimers(selected);
    const selectedSettlement=selected.status==='settled'?settlementBenchmarks(selected):null;
    if(selectedSettlement)selected={...selected,strike:selectedSettlement.strike,close:selectedSettlement.close};
    intervals=[selected];
    const completed=selected.status==='settled'&&Number.isFinite(selected.strike)&&Number.isFinite(selected.close);
    const state=selected.status==='queued'?'upcoming':selected.status==='settled'?(completed?'completed':'pending'):'live';
    set($('market-detail').dataset,'state',state);
    const signature=`${model.coin.symbol}:${minutes}:${selected.startsAt}:${model.feedMode}:${state}:${completed?model.outcome(selected.strike,selected.close):''}`;
    set($('detail-title'),'textContent',`${model.coin.name} price chart`);
    set($('play-coin-icon'),'hidden',!model.coin.icon);
    if(model.coin.icon)attribute($('play-coin-icon'),'src',model.coin.icon);
    set($('play-coin-icon'),'alt',model.coin.name);
    set($('play-coin-fallback'),'hidden',!!model.coin.icon);
    set($('play-coin-fallback'),'textContent',model.coin.symbol);
    attribute($('play-interval-clock'),'data-duration',minutes);
    attribute($('play-interval-clock'),'aria-label',`${model.durationPhrase(minutes)} interval`);
    set($('play-interval-minutes'),'textContent',model.durationValueLabel(minutes));
    const unitLabel=$('play-interval-clock').querySelector?.('small');
    if(unitLabel)set(unitLabel,'textContent',model.durationUnitLabel(minutes).toUpperCase());
    set($('detail-context'),'textContent',`${new Date(anchor).toISOString().slice(0,10)} · ${model.feedMode==='demo'?'Synthetic preview':selectedStart!==null||model.isHistorical?'Browsing selected interval':'Following the current interval'} · UTC`);
    set($('play-timeframe'),'textContent',`${selected.start} – ${selected.end} UTC`);
    if(force||signature!==lastSignature){
      lastSignature=signature;
      cardFields=new WeakMap();
      $('detail-cards').innerHTML=intervals.map((m,index)=>window.PredictSegmentCard.markup(m,{index})).join('');
    }
    const quoteFresh=model.feedMode==='demo'||(model.spotStatus==='ready'&&Number.isFinite(model.priceUpdatedAt)&&Date.now()-model.priceUpdatedAt<=(model.coin.maxPriceAgeMs||model.DEFAULT_MAX_PRICE_AGE_MS)&&model.priceUpdatedAt<=Date.now()+model.MAX_FUTURE_QUOTE_SKEW_MS&&!model.paused);
    const fresh=quoteFresh&&(model.feedMode==='demo'||model.feedConnection==='connected');
    // Show live Up/Down odds whenever the open interval has enough price context; order readiness gates submit inside the ticket.
    const chance=selected.status==='open'?model.estimateChances(selected,model.spot,now,model.volatility)
      :selected.status==='queued'?{up:50,down:50,label:'BASELINE'}
      :null;
    const timelineLive=!model.isHistorical&&quoteFresh?{t:model.priceUpdatedAt,price:model.spot}:null;
    const benchmarks=Number.isFinite(selected.strike)?{strike:selected.strike,close:completed?selected.close:null}:null;
    const trail=[...(cached?.ticks||[]),...(model.secondPoints||[])];
    const timeline=model.minutePlot(candles,selected.startsAt,selected.endsAt,now,timelineLive,trail,benchmarks);
    plotSamples=timeline.samples||[];
    plotRange=plotSamples.length&&Number.isFinite(timeline.low)&&Number.isFinite(timeline.high)
      ?{start:selected.startsAt,end:selected.endsAt,low:timeline.low,high:timeline.high}:null;
    const nextHoverKey=`${model.coin.symbol}:${selected.startsAt}:${selected.endsAt}`;
    if(nextHoverKey!==hoverKey){hoverKey=nextHoverKey;clearHover();}
    window.PredictMinuteTrend.render($('play-minute-heatmap'),{candles,startsAt:selected.startsAt,endsAt:selected.endsAt,now,historical:model.isHistorical,label:'this interval'});
    attribute($('play-up'),'d',timeline.up);attribute($('play-down'),'d',timeline.down);attribute($('play-line'),'d',timeline.line);
    attribute($('play-tip'),'visibility',timeline.tip?'visible':'hidden');
    if(timeline.tip){attribute($('play-tip'),'cx',timeline.tip.x);attribute($('play-tip'),'cy',timeline.tip.y);}
    const startGuide=timeline.guides?.find(g=>g.kind==='start'),closeGuide=timeline.guides?.find(g=>g.kind==='close');
    attribute($('play-start-guide'),'visibility',startGuide?'visible':'hidden');
    attribute($('play-close-guide'),'visibility',closeGuide?'visible':'hidden');
    if(startGuide)attribute($('play-start-guide'),'d',startGuide.path);
    if(closeGuide)attribute($('play-close-guide'),'d',closeGuide.path);
    set($('play-start-label'),'hidden',!startGuide);
    set($('play-close-label'),'hidden',!closeGuide);
    const settledDirection=completed?model.outcome(selected.strike,selected.close):'';
    /** Keep guide labels off the price path: Close below on down, above on up. */
    const guidePlacement=(kind,direction,y)=>{
      if(direction!=='up'&&direction!=='down')return '';
      const preferBelow=kind==='close'?direction==='down':direction==='up';
      const pct=y/130*100;
      if(preferBelow)return pct>88?'above':'below';
      return pct<12?'below':'above';
    };
    if(startGuide){
      set($('play-start-label'),'textContent',`Start ${price(startGuide.price)}`);
      set($('play-start-label').style,'top',`${startGuide.y/130*100}%`);
      set($('play-start-label').dataset,'placement',guidePlacement('start',settledDirection,startGuide.y));
    }else set($('play-start-label').dataset,'placement','');
    if(closeGuide){
      set($('play-close-label'),'textContent',`Close ${price(closeGuide.price)}`);
      set($('play-close-label').style,'top',`${closeGuide.y/130*100}%`);
      set($('play-close-label').dataset,'direction',settledDirection);
      set($('play-close-label').dataset,'placement',guidePlacement('close',settledDirection,closeGuide.y));
      attribute($('play-close-guide'),'data-direction',settledDirection);
    }else{
      set($('play-close-label').dataset,'direction','');
      set($('play-close-label').dataset,'placement','');
      attribute($('play-close-guide'),'data-direction','');
    }
    const cursor=Math.max(0,Math.min(1000,(now-intervals[0].startsAt)/(minutes*60000)*1000));
    set($('play-cursor'),'hidden',selected.status!=='open');
    set($('play-cursor').style,'left',`${cursor/10}%`);
    set($('play-cutoff').style,'left',`${100-5/(minutes*60)*100}%`);
    set($('play-now-label'),'textContent',completed?'COMPLETED':state==='pending'?'PENDING':state==='live'?'':'UPCOMING');
    set($('play-now-label'),'hidden',state==='live');
    set($('play-now-label'),'className',completed?'badge amber completed-label':state==='pending'?'badge neutral':'');
    const wall=Date.now();
    const urgency=intervalUrgency(selected,Math.max(now,wall));
    set($('market-detail').dataset,'urgency',urgency);
    set($('play-live'),'hidden',selectedStart===null&&!model.isHistorical);
    set($('play-previous'),'disabled',selected.startsAt-minutes*60000-60000<Date.now()-30*86400000);
    set($('play-next'),'disabled',intervals[0].startsAt>now);
    set($('play-chart-empty'),'hidden',!!timeline.line||timeline.count>0);
    set($('play-chart-empty'),'textContent',selected.status==='queued'?'Chart begins when this play opens':historyRequest?.key===key?'Loading selected interval…':cached?.error?'Minute history unavailable · retrying automatically':'No minute candles available for this interval');
    const times=`<span>${selected.start}</span><span>${selected.end}</span>`;
    if($('play-times').innerHTML!==times)$('play-times').innerHTML=times;
    const yourSide=renderYourBets(selected,$('play-your-bet'));
    const chartFrame=$('play-chart-frame')||$('play-chart')?.parentElement;
    if(chartFrame?.dataset)set(chartFrame.dataset,'yourSide',yourSide);
    $('detail-cards').querySelectorAll('[data-detail-index]').forEach((card,index)=>{
      const m=intervals[index],/** Find an indexed field within one interval card. */ get=selector=>field(card,selector),queued=m.status==='queued',closed=m.status==='settled';
      const live=!model.isHistorical&&!closed&&!queued&&fresh?{t:model.priceUpdatedAt,price:model.spot}:null;
      const result=closed&&Number.isFinite(m.strike)&&Number.isFinite(m.close)?model.outcome(m.strike,m.close):null;
      renderPredictionTags(m,get('predictions'));
      attribute(get('coin'),'src',model.coin.icon||'assets/coins/btc.svg');set(get('coin'),'alt',model.coin.name);
      set(get('coin-name'),'textContent',model.coin.symbol);
      set(get('coin-name'),'hidden',!!model.coin.icon);
      set(get('status'),'textContent',queued?'UPCOMING':closed?(result?'COMPLETED':'PENDING'):'OPEN');
      set(get('status'),'className',`badge ${queued?'neutral':closed?(result==='up'?'green':result==='down'?'red':'neutral'):'green'}`);
      // Settled plays keep the time range only — no "Interval ended" countdown beside it.
      set($('play-countdown'),'textContent',closed?'':model.formatCountdown({status:m.status,startsAt:m.startsAt,endsAt:m.endsAt,now}));
      set($('play-countdown'),'hidden',closed);
      set(get('strike'),'textContent',queued?'Set at open':price(m.strike));
      set(get('price-label'),'textContent',closed?'Closing price':'Live price');set(get('price'),'textContent',closed?price(m.close):live?price(live.price):'—');
      const displayedPrice=closed?m.close:live?.price;
      set(get('price').dataset,'direction',Number.isFinite(displayedPrice)&&Number.isFinite(m.strike)?(displayedPrice>=m.strike?'up':'down'):'');
      set(get('chances'),'hidden',closed);
      window.PredictSegmentCard.updateOdds(get('up-chance'),chance?.up,'Up');
      window.PredictSegmentCard.updateOdds(get('down-chance'),chance?.down,'Down');
      const movement=queued?null:window.PredictSegmentCard.priceMovement(m.strike,displayedPrice);
      const percent=movement?`${movement.percent<0?'−':'+'}${movementFormatter.format(Math.abs(movement.percent))}%`:'';
      const vs=queued||!Number.isFinite(displayedPrice)?null:vsBenchmark(m.strike,displayedPrice);
      const vsNode=$('play-vs-benchmark');
      set(vsNode,'hidden',!vs);
      set(vsNode,'textContent',vs?.text||'');
      set(vsNode,'title',vs?.label||'');
      set(vsNode.dataset,'direction',vs?.direction||'');
      const startNode=$('play-start-price'),nowNode=$('play-now-price');
      set(startNode,'hidden',queued||!Number.isFinite(m.strike));
      set($('play-start-value'),'textContent',price(m.strike));
      set(nowNode,'hidden',!Number.isFinite(displayedPrice));
      set($('play-now-text'),'textContent',closed?'Close':'Now');
      set($('play-now-value'),'textContent',price(displayedPrice));
      set(nowNode.dataset,'direction',vs?.direction||'');
      set(get('summary'),'hidden',!!chance&&!closed);
      set(get('summary'),'textContent',queued?'Benchmark is set when this interval opens.':result?`${result==='up'?'↑ Up':'↓ Down'} wins`:closed?'Awaiting exact settlement candles':'Waiting for fresh price and benchmark data');
      set(get('movement'),'hidden',!movement);
      set(get('movement'),'textContent',movement?(result?percent:`${movement.direction==='up'?'↑ Up':'↓ Down'} ${percent}`):'');
      set(get('movement').dataset,'direction',movement?movement.direction:'');
      set(get('result').style,'color',result==='up'?'var(--green)':result==='down'?'var(--red)':'var(--muted)');
      const action=get('action');set(action,'hidden',false);
      // Open the prediction ticket on click; only the final cutoff blocks Up/Down/Predict.
      // Feed/history/quote readiness still gates the Predict button inside the dialog.
      const order=model.dataStatus(model,m,Date.now());
      const locked=!closed&&!queued&&Number.isFinite(m.endsAt)&&wall>=m.endsAt-model.BETTING_CUTOFF_MS;
      const urgencyHint=urgency==='locked'?'Betting closed · final 5 seconds':urgency==='closing'?'Closing soon · final 30 seconds':'';
      set(action,'disabled',locked);
      attribute(action,'title',closed||queued?'':urgencyHint||(order.ready?'Open prediction ticket':order.reason));
      for(const node of [get('up-chance'),get('down-chance')]){
        set(node,'disabled',closed||queued||locked);
        attribute(node,'title',closed||queued||locked?(urgencyHint||''):urgencyHint||(order.ready?`Predict ${node.dataset.predictSide==='down'?'Down':'Up'}`:order.reason));
      }
    });
    window.dispatchEvent(new CustomEvent('detail-market-active',{detail:{market:selected}}));
  }
  window.addEventListener('market-interval-select',event=>selectInterval(event.detail?.minutes,event.detail?.startsAt));
  $('show-detail').addEventListener('click',()=>showDetail(true));$('show-overview').addEventListener('click',()=>showDetail(false));
  $('market-grid').addEventListener('dblclick',event=>{
    if(event.target.closest('button, a, input, select, textarea, [contenteditable]'))return;
    const card=event.target.closest('[data-market]');
    const interval=card&&model.markets.find(item=>item.id===card.dataset.market);
    if(!interval)return;
    selectInterval(interval.minutes,interval.startsAt);
    showDetail(true);
  });
  // Delegate from #market-detail: #detail-cards / .play-segment use display:contents,
  // so listeners on those nodes are skipped in some browsers.
  const detailRoot=$('market-detail');
  detailRoot.addEventListener('dblclick',event=>{
    if(event.target.closest('button, a, input, select, textarea, [contenteditable]'))return;
    const card=event.target.closest('[data-detail-index]');
    const interval=card&&intervals[Number(card.dataset.detailIndex)];
    if(!interval)return;
    const hour=Math.floor(interval.startsAt/3600000)*3600000;
    showDetail(false);
    if(hour!==model.displayHour&&hour<=Math.floor(model.now/3600000)*3600000){
      window.dispatchEvent(new CustomEvent('market-hour-select',{detail:{hour}}));
    }
  });
  document.querySelectorAll('[data-detail-duration]').forEach(button=>button.addEventListener('click',()=>{
    selectInterval(Number(button.dataset.detailDuration));
  }));
  detailRoot.addEventListener('click',event=>{
    const button=event.target.closest('[data-detail-predict]');if(!button||button.disabled)return;
    const m=intervals[Number(button.dataset.detailPredict)];
    if(m)window.dispatchEvent(new CustomEvent('detail-predict',{detail:{id:m.id,startsAt:m.startsAt,market:m,side:button.dataset.predictSide}}));
  });
  const /** Move the selected play by one interval in either direction. */ move=direction=>{
    const current=intervals[0];if(!current)return;
    selectedStart=current.startsAt+direction*minutes*60000;
    render(true);
  };
  $('play-previous').addEventListener('click',()=>move(-1));
  $('play-next').addEventListener('click',()=>move(1));
  $('play-live').addEventListener('click',()=>{selectedStart=null;if(model.isHistorical)$('current-hour').click();render(true);});
  /** Find the plotted sample nearest to a chart x coordinate. */
  function nearestSample(viewX){
    if(!plotRange||!plotSamples.length)return null;
    const target=plotRange.start+Math.min(1,Math.max(0,viewX/1000))*(plotRange.end-plotRange.start);
    let best=plotSamples[0],bestDistance=Math.abs(best.t-target);
    for(let i=1;i<plotSamples.length;i++){
      const distance=Math.abs(plotSamples[i].t-target);
      if(distance<bestDistance){best=plotSamples[i];bestDistance=distance;}
    }
    return best;
  }
  /** Show the price and UTC time under the pointer. */
  function updateHover(event){
    const chart=$('play-chart'),bounds=chart.getBoundingClientRect?.();
    if(!bounds||!bounds.width||!plotRange||!plotSamples.length){clearHover();return;}
    const viewX=((event.clientX-bounds.left)/bounds.width)*1000;
    const sample=nearestSample(viewX);
    if(!sample){clearHover();return;}
    const span=plotRange.end-plotRange.start,scale=plotRange.high-plotRange.low;
    if(!(span>0)||!(scale>0)){clearHover();return;}
    const x=((sample.t-plotRange.start)/span)*1000;
    const y=116-(sample.price-plotRange.low)/scale*102;
    attribute($('play-hover-x'),'visibility','visible');
    attribute($('play-hover-x'),'x1',x.toFixed(3));
    attribute($('play-hover-x'),'x2',x.toFixed(3));
    attribute($('play-hover-tip'),'visibility','visible');
    attribute($('play-hover-tip'),'cx',x.toFixed(3));
    attribute($('play-hover-tip'),'cy',y.toFixed(3));
    const tooltip=$('play-chart-tooltip');
    set(tooltip,'hidden',false);
    set(tooltip,'textContent',`${clock(sample.t)} UTC · ${price(sample.price)}`);
    set(tooltip.style,'left',`${Math.min(Math.max((x/1000)*100,8),92)}%`);
    set(tooltip.style,'top',`${Math.min(Math.max(y/130*100,8),88)}%`);
  }
  $('play-chart').addEventListener('pointermove',updateHover);
  $('play-chart').addEventListener('pointerleave',clearHover);
  $('play-chart').addEventListener('pointerdown',updateHover);
  /** Prefer the soonest unsettled contest play for the newly selected coin. */
  function pendingPlayForCoin(){
    const account=window.Predict60Account;
    syncPredictionIndex();
    if(!account?.user||model.feedMode==='demo')return null;
    const now=Date.now();
    const open=(account.predictions||[]).filter(p=>p.mode==='contest'&&p.coin===model.coin.symbol&&p.settled_at==null&&Number.isFinite(p.starts_at)&&p.ends_at*1000>now);
    if(!open.length)return null;
    open.sort((a,b)=>a.ends_at-b.ends_at);
    if(durationSelected){
      const match=open.find(p=>{
        const mins=Number(String(p.market_id||'').split('-')[0])||Math.round((p.ends_at-p.starts_at)/60);
        return mins===minutes;
      });
      if(match)return match;
    }
    return open[0];
  }
  window.addEventListener('coin-change',()=>{
    cancelRangeLoads();historyCache.clear();clearHover();
    const pending=pendingPlayForCoin();
    if(pending){
      const mins=Number(String(pending.market_id||'').split('-')[0])||Math.round((pending.ends_at-pending.starts_at)/60);
      if(model.isPlayDuration(mins))minutes=mins;
      selectedStart=pending.starts_at*1000;
      durationSelected=true;
      showDetail(true);
      return;
    }
    selectedStart=null;
    render(true);
  });
  showDetail(true);
  // One render per chart tick: structural and chances events are mutually exclusive from syncMarkets.
  window.addEventListener('btc-market-update',()=>render());
  window.addEventListener('btc-chances-update',()=>render());
  window.addEventListener('account-update',()=>{predictionSource=null;render();});
  window.addEventListener('pagehide',()=>{cancelRangeLoads();clearHover();});
})();
