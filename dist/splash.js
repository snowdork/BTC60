/** @module splash
 * Queue celebratory popups for hourly credit grants and newly settled predictions.
 */
(() => {
  const account=window.Predict60Account;
  if(!account)return;
  const currency=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const /** Format stored hundredths as game credits. */ money=cents=>currency.format((cents||0)/100)+' credits';
  const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let dialog,eyebrow,title,message,detail,layer,action;
  let queue=[],busy=false,primed=false;
  const seen=new Set();

  /** Create the shared announcement dialog once and wire dismiss controls. */ function ensure(){
    if(dialog)return;
    dialog=document.createElement('dialog');
    dialog.id='announce-dialog';
    dialog.className='announce-splash';
    dialog.setAttribute('aria-labelledby','announce-title');
    dialog.innerHTML=`<div class="announce-sprinkles" id="announce-sprinkles" aria-hidden="true"></div><div class="announce-card"><p class="eyebrow" id="announce-eyebrow"></p><h2 id="announce-title"></h2><p id="announce-message"></p><p class="announce-detail" id="announce-detail"></p><button type="button" class="submit-prediction" id="announce-close">Continue</button></div>`;
    document.body.append(dialog);
    eyebrow=dialog.querySelector('#announce-eyebrow');
    title=dialog.querySelector('#announce-title');
    message=dialog.querySelector('#announce-message');
    detail=dialog.querySelector('#announce-detail');
    layer=dialog.querySelector('#announce-sprinkles');
    action=dialog.querySelector('#announce-close');
    action.addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>{busy=false;layer.replaceChildren();drain();});
  }

  /** Scatter short-lived color bits for win, lose, or hourly celebrations. */ function sprinkles(kind){
    layer.replaceChildren();
    if(reduce)return;
    const palette=kind==='win'?['#00e676','#ffb300','#00d4ff','#ffffff']
      :kind==='lose'?['#ff1744','#ff6a84','#878e89','#ffb300']
      :['#00e676','#ffb300','#00d4ff','#9fe870'];
    for(let index=0;index<52;index++){
      const bit=document.createElement('span');
      bit.className='announce-sprinkle';
      bit.style.setProperty('--x',`${Math.random()*100}%`);
      bit.style.setProperty('--delay',`${Math.random()*0.55}s`);
      bit.style.setProperty('--dur',`${0.85+Math.random()*0.9}s`);
      bit.style.setProperty('--drift',`${(Math.random()*40)-20}px`);
      bit.style.setProperty('--rot',`${Math.random()*520-160}deg`);
      bit.style.background=palette[index%palette.length];
      layer.append(bit);
    }
  }

  /** Push one announcement and show it when the dialog is free. */ function enqueue(item){
    queue.push(item);
    drain();
  }

  /** Present the next queued announcement without overlapping dialogs. */ function drain(){
    if(busy||!queue.length||document.hidden)return;
    ensure();
    const item=queue.shift();
    busy=true;
    const mode=item.kind==='hourly'?'hourly':(item.prediction.outcome===item.prediction.side?'win':'lose');
    dialog.classList.remove('hourly','win','lose');
    dialog.classList.add(mode);
    if(item.kind==='hourly'){
      eyebrow.textContent='HOURLY BONUS';
      title.textContent='Congrats!';
      message.textContent='You just earned 10,000 credits for staying active this hour.';
      detail.textContent='Keep playing — keep getting free credits every hour you are logged on.';
      action.textContent="Let's play";
      sprinkles('hourly');
    }else{
      const prediction=item.prediction;
      const won=mode==='win';
      const net=(prediction.payout_cents||0)-prediction.cost_cents;
      eyebrow.textContent=won?'PREDICTION WON':'PREDICTION LOST';
      title.textContent=won?'Nice call!':'Not this time';
      message.textContent=won
        ?`Your ${prediction.side==='up'?'Up':'Down'} call on ${prediction.coin} paid ${money(prediction.payout_cents)}.`
        :`Your ${prediction.side==='up'?'Up':'Down'} call on ${prediction.coin} settled against you.`;
      detail.textContent=won
        ?`Net +${money(net)} · Keep playing for the next hourly bonus.`
        :`${money(prediction.cost_cents)} settled · Stay active for the next hourly 10k.`;
      action.textContent=won?'Collect & continue':'Play the next one';
      sprinkles(mode);
    }
    if(!dialog.open)dialog.showModal();
  }

  window.addEventListener('account-update',()=>{
    if(!account.user){
      primed=false;seen.clear();queue=[];
      if(dialog?.open)dialog.close();
      return;
    }
    if(account.contestWallet?.hourBonusSplash)enqueue({kind:'hourly'});
    const predictions=account.predictions||[];
    if(!primed){
      predictions.forEach(prediction=>{if(prediction.settled_at!=null)seen.add(prediction.id);});
      primed=true;
      return;
    }
    predictions.forEach(prediction=>{
      if(prediction.settled_at==null||seen.has(prediction.id))return;
      seen.add(prediction.id);
      enqueue({kind:'settlement',prediction});
    });
  });
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)drain();});
})();
