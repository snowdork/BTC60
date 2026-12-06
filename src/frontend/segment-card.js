/** @module segment-card
 * Share the same interval card structure between the full-hour and selected-play views.
 */
(function(root){
  'use strict';
  const changeFormatter=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:4});
  /** Describe actual price movement from a positive starting benchmark, independently of forecast odds. */
  function priceMovement(start,current){
    if(!Number.isFinite(start)||start<=0||!Number.isFinite(current)||current<=0)return null;
    const percent=(current-start)/start*100,direction=percent>=0?'up':'down';
    return {direction,percent,label:`${direction==='up'?'↑ Up +':'↓ Down −'}${changeFormatter.format(Math.abs(percent))}% from start`};
  }
  const oddsStates=new WeakMap();
  /** Animate a displayed percentage change once; unchanged odds stay still. */
  function updateOdds(node,value,side){
    if(!node)return;
    const next=Number.isFinite(value)?value:null,previous=oddsStates.get(node);
    if(previous&&previous.value===next)return;
    previous?.animation?.cancel();
    node.textContent=next===null?'—':String(next);
    node.setAttribute('aria-label',next===null?`${side} chance unavailable`:`${side} ${next}% estimated chance`);
    const state={value:next};oddsStates.set(node,state);
    if(next===null||previous?.value==null||root.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
    state.animation=node.animate?.([
      {transform:'translateY(0) scale(1)',filter:'brightness(1)',textShadow:'0 0 0 currentColor'},
      {transform:'translateY(-3px) scale(1.1)',filter:'brightness(1.6)',textShadow:'0 0 18px currentColor',offset:.3},
      {transform:'translateY(0) scale(1)',filter:'brightness(1)',textShadow:'0 0 0 currentColor'}
    ],{duration:650,easing:'ease-out',iterations:1});
  }
  /** Escape template text while leaving instrument names and prices to DOM text updates. */
  function escape(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  /** Build one interval card with identical layout and view-specific control identifiers. */
  function markup(m,{index=null,selected=false}={}){
    const detail=index!==null,closed=m.status==='settled',queued=m.status==='queued';
    const result=closed&&Number.isFinite(m.strike)&&Number.isFinite(m.close)?(m.close>=m.strike?'up':'down'):null;
    const state=queued?'upcoming':closed?(result?'completed':'pending'):'live';
    const heading=queued?'Upcoming play':closed?(result?'Completed play':'Settlement pending'):'Current play';
    const status=queued?'UPCOMING':closed?(result?'COMPLETED':'PENDING'):'OPEN';
    const date=Number.isFinite(m.startsAt)?new Date(m.startsAt).toISOString().slice(0,10):'';
    const model=root.PredictModel;
    const phrase=model?.durationPhrase?.(m.minutes)||`${m.minutes}-minute`;
    const value=model?.durationValueLabel?.(m.minutes)??String(m.minutes);
    const unit=(model?.durationUnitLabel?.(m.minutes)||'min').toUpperCase();
    const startingPrice='<div class="segment-start-quote"><span>Starting price</span><strong data-detail-strike class="segment-benchmark-price">—</strong></div>';
    const currentPrice=`<div class="segment-live-quote"><span data-detail-price-label>${closed?'Closing price':'Live price'}</span><strong data-detail-price class="segment-current-price">—</strong></div>`;
    return `<article role="group" class="panel play-segment detail-card ${detail?'':'market-card'} ${m.status} ${state==='pending'?'pending':''} ${selected?'selected':''}" data-state="${state}" ${detail?`data-detail-index="${index}" aria-current="true"`:`data-market="${escape(m.id)}"`} aria-label="${escape(phrase)} play ${escape(m.start)} to ${escape(m.end)} UTC">
      <div class="detail-card-heading">
      <div class="segment-identity"><span class="interval-clock" data-duration="${m.minutes}" role="img" aria-label="${escape(phrase)} interval"><strong aria-hidden="true">${escape(value)}</strong><small aria-hidden="true">${escape(unit)}</small></span><img data-detail-coin width="36" height="36" alt=""><strong data-detail-coin-name hidden></strong><div><strong class="detail-range">${escape(m.start)} – ${escape(m.end)} UTC</strong><span class="detail-date">${date}</span></div></div>
      <div class="segment-heading-labels"><h3 class="segment-state-label">${heading}</h3><span data-detail-status class="badge ${queued||state==='pending'?'neutral':result==='down'?'red':'green'}">${status}</span></div>${result?`<span class="play-settlement-arrow ${result}" role="img" aria-label="${result==='up'?'Up':'Down'} wins"><span aria-hidden="true">${result==='up'?'↑':'↓'}</span></span>`:''}<div class="play-prediction-tags" ${detail?'data-detail-predictions':`data-predictions="${escape(m.id)}"`} hidden></div>
      </div>
      <div class="segment-body">
      ${detail?'<div class="segment-price-hud" role="group" aria-label="Interval prices and movement">':''}
      <div class="detail-prices">${detail?startingPrice+currentPrice:currentPrice+startingPrice}<span data-reference-price="${escape(m.id)}" hidden></span></div>
      <p data-detail-result class="detail-result"><span data-detail-movement class="segment-movement" hidden></span><span data-detail-summary class="segment-summary" hidden></span></p>
      ${detail?'</div>':''}
      <div class="segment-prediction-controls">
      <div data-detail-chances class="segment-chances"><button type="button" data-detail-up-chance data-predict-side="up" ${detail?`data-detail-predict="${index}"`:`data-segment-action="${escape(m.id)}"`} class="segment-odds-up" aria-haspopup="dialog" aria-controls="prediction-dialog" aria-label="Up chance unavailable" disabled>—</button><button type="button" data-detail-down-chance data-predict-side="down" ${detail?`data-detail-predict="${index}"`:`data-segment-action="${escape(m.id)}"`} class="segment-odds-down" aria-haspopup="dialog" aria-controls="prediction-dialog" aria-label="Down chance unavailable" disabled>—</button></div>
      <button type="button" class="segment-action" ${detail?`data-detail-action data-detail-predict="${index}" aria-haspopup="dialog" aria-controls="prediction-dialog"`:`data-segment-action="${escape(m.id)}" aria-haspopup="dialog" aria-controls="prediction-dialog"`}><span class="segment-action-label">${closed?'Result':queued?'Details':'Predict'}</span></button>
      </div>
      </div>
      ${detail?'':`<p data-detail-countdown data-remaining="${escape(m.id)}" class="detail-countdown">${escape(m.remaining)}</p>`}
      ${detail?'':'<span class="segment-direction" data-direction-indicator hidden role="img"><span class="segment-direction-change" hidden></span><span class="segment-direction-arrow" aria-hidden="true"></span></span>'}
      ${detail?'':`<span class="segment-time-markers" aria-hidden="true"><span class="prediction-cutoff-marker" style="left:${100-5/(m.minutes*60)*100}%"></span><span class="segment-now-line" data-segment-now hidden></span></span>`}
    </article>`;
  }
  if(typeof module!=='undefined'&&module.exports)module.exports={markup,priceMovement,updateOdds};
  else root.PredictSegmentCard={markup,priceMovement,updateOdds};
})(typeof window!=='undefined'?window:globalThis);
