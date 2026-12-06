/** @module bootstrap
 * Load authenticated category and instrument configuration before starting the prediction terminal.
 */
(async()=>{
  const picker=document.querySelector('.coin-picker');
  try{
    await window.Predict60Account.loaded;
    // Do not request market configuration until the restored account is authenticated.
    if(!window.Predict60Account.user){location.replace('welcome.html');return;}
    if(location.protocol==='file:')throw Error('Open the terminal through python3 src/backend/server.py, not a file preview.');
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
    let response;try{response=await fetch('/api/coins',{signal:controller.signal,cache:'no-store'});}finally{clearTimeout(timeout);}
    if(!response.ok||!response.headers.get('Content-Type')?.includes('application/json'))throw Error('Coin API unavailable. Run or restart python3 src/backend/server.py and open http://127.0.0.1:8000/index.html.');
    const data=await response.json();
    const categoryId=new URLSearchParams(location.search||'').get('category')||'crypto';
    const categoryResponse=await fetch('/api/categories',{cache:'no-store',signal:AbortSignal.timeout(8000)});
    if(!categoryResponse.ok)throw Error('Market categories unavailable. Restart python3 src/backend/server.py.');
    const category=(await categoryResponse.json()).categories.find(item=>item.id===categoryId);
    if(!category)throw Error('This category is unavailable. Choose another market from the category screen.');
    // Coming-soon categories never initialize a prediction terminal.
    if(category.availability==='coming_soon'){location.replace('categories.html');return;}
    window.Predict60Category=category;
    document.body.dataset.category=category.id;
    document.body.style.setProperty('--category-accent',category.accent);
    document.body.style.setProperty('--category-background',category.background);
    const categoryLink=document.getElementById('category-switch');
    categoryLink.textContent='← Categories';
    categoryLink.href=`categories.html?desk=${encodeURIComponent(category.id)}`;
    categoryLink.title=`Browse categories · ${category.name} selected`;
    document.title=`${category.name} desk · Predict60`;
    const deskCategory=document.getElementById('market-desk-category');
    const deskUnit=document.getElementById('market-desk-unit');
    if(deskCategory)deskCategory.textContent=`${category.name} desk`;
    if(deskUnit)deskUnit.textContent=category.unit||'USD';
    picker.setAttribute('aria-label',`Choose ${category.name} instrument`);
    document.querySelector('.market-workspace').setAttribute('aria-label',`${category.name} prediction markets`);
    window.Predict60MarketConfig=data.marketConfig;
    window.PredictCoins=window.PredictCoinCatalog.createCatalog(data.coins,category.id);
    if(!window.PredictCoins.available.length)throw Error('No instruments are currently available for predictions.');
    picker.replaceChildren(...window.PredictCoins.available.map(coin=>{
      const button=document.createElement('button');button.type='button';button.className='coin-button';button.dataset.coin=coin.symbol;button.setAttribute('aria-label',`Select ${coin.name}`);button.setAttribute('aria-pressed','false');button.title=`${coin.name} (${coin.symbol})`;
      const label=document.createElement('span');label.textContent=coin.symbol;label.hidden=!!coin.icon;
      if(coin.icon){const icon=document.createElement('img');icon.src=coin.icon;icon.alt='';icon.width=36;icon.height=36;icon.addEventListener('error',()=>{icon.hidden=true;label.hidden=false;});button.append(icon);}
      button.append(label);return button;
    }));
    const coinButtons=[...picker.querySelectorAll('[data-coin]')];
    const durationButtons=[...document.querySelectorAll('[data-detail-duration]')];
    const hourlyPredictions=new Map();
    const hourlyDurationPredictions=new Map();
    let predictionSource=null,predictionUser=null,predictionsDirty=true,pendingPredictions=[];
    let lastPredictionTime=-Infinity,nextPredictionChange=0;
    /** Reindex pending directions only when account data or time boundaries change. */ function updateCoinPredictions(){
      const account=window.Predict60Account;
      const changed=predictionsDirty||predictionSource!==account.predictions||predictionUser!==account.user;
      const now=Date.now()/1000;
      if(!changed&&now>=lastPredictionTime&&now<nextPredictionChange){lastPredictionTime=now;return;}
      if(changed){
        predictionSource=account.predictions;predictionUser=account.user;predictionsDirty=false;
        pendingPredictions=account.user?(account.predictions||[]).filter(prediction=>prediction.mode==='contest'&&prediction.settled_at==null&&Number.isFinite(prediction.starts_at)&&Number.isFinite(prediction.ends_at)&&(prediction.side==='up'||prediction.side==='down')):[];
      }
      hourlyPredictions.clear();hourlyDurationPredictions.clear();
      lastPredictionTime=now;nextPredictionChange=Infinity;
      for(const prediction of pendingPredictions){
        if(prediction.ends_at<=now)continue;
        nextPredictionChange=Math.min(nextPredictionChange,prediction.starts_at>now?prediction.starts_at:prediction.ends_at);
        if(prediction.starts_at>now)continue;
        const hour=Math.floor(prediction.starts_at/3600)*3600;
        if(!hourlyPredictions.has(hour))hourlyPredictions.set(hour,new Map());
        const states=hourlyPredictions.get(hour);
        states.set(prediction.coin,(states.get(prediction.coin)||0)|(prediction.side==='up'?1:2));
        const minutes=Number(prediction.market_id?.split('-')[0])||(prediction.ends_at-prediction.starts_at)/60;
        const playDurations=window.PredictModel?.PLAY_DURATIONS||[5,15,30,60,240,720,1440];
        if(!playDurations.includes(minutes))continue;
        if(!hourlyDurationPredictions.has(hour))hourlyDurationPredictions.set(hour,new Map());
        const durations=hourlyDurationPredictions.get(hour),key=`${prediction.coin}:${minutes}`;
        durations.set(key,(durations.get(key)||0)|(prediction.side==='up'?1:2));
      }
    }
    /** Show predictions for the displayed hour independently of the selected coin's inner highlight. */ function renderCoinPredictions(){
      updateCoinPredictions();
      const model=window.PredictModel;
      const displayedStart=model?.markets?.find(m=>m.minutes===60)?.startsAt;
      const hour=Number.isFinite(displayedStart)?displayedStart/1000:Math.floor(Date.now()/3600000)*3600;
      const states=model?.feedMode==='demo'?null:hourlyPredictions.get(hour);
      for(const button of coinButtons){
        const state=states?.get(button.dataset.coin)||0;
        const coin=window.PredictCoins.getCoin(button.dataset.coin);
        const marker=state?'pending':'none';
        if(button.dataset.prediction===marker)continue;
        button.dataset.prediction=marker;
        const detail=state?' · Active pending predictions in this hour':'';
        button.title=`${coin.name} (${coin.symbol})${detail}`;
        button.setAttribute('aria-label',`Select ${coin.name}${detail}`);
      }
      const durations=model?.feedMode==='demo'?null:hourlyDurationPredictions.get(hour);
      for(const button of durationButtons){
        const minutes=Number(button.dataset.detailDuration),symbol=model?.coin?.symbol;
        const state=symbol?durations?.get(`${symbol}:${minutes}`)||0:0;
        const marker=state===3?'mixed':state===1?'up':state===2?'down':'none';
        const phrase=model?.durationPhrase?.(minutes)||`${minutes}-minute`;
        const context=`${phrase} plays${symbol?' for '+symbol:''}`;
        const direction=state===3?'Up and Down':state===1?'Up':state===2?'Down':'';
        const detail=direction?` · ${direction} prediction${state===3?'s':''} in this hour`:'';
        const title=context+detail;
        if(button.dataset.prediction!==marker)button.dataset.prediction=marker;
        if(button.title===title)continue;
        button.title=title;
        button.setAttribute('aria-label','Select '+title);
      }
    }
    window.addEventListener('account-update',()=>{predictionsDirty=true;renderCoinPredictions();});
    window.addEventListener('btc-market-update',renderCoinPredictions);
    window.addEventListener('coin-change',renderCoinPredictions);
    renderCoinPredictions();
    const coinPredictionTimer=setInterval(renderCoinPredictions,1000);
    window.addEventListener('pagehide',()=>clearInterval(coinPredictionTimer),{once:true});
    for(const src of ['market-model.js','minute-trend.js','segment-card.js','app.js','market-detail.js','btc-chart.js'])await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=src;script.onload=/** Handle the load event for the current transport or resource. */ ()=>{try{if(src==='market-model.js')window.PredictModel.configure(window.Predict60MarketConfig);resolve();}catch(error){reject(error);}};script.onerror=/** Handle the error event for the current transport or resource. */ ()=>reject(Error('Unable to load the terminal.'));document.head.append(script);});
  }catch(error){
    picker.textContent='Markets unavailable';
    const connectionError=error instanceof TypeError||error.name==='AbortError'||error instanceof SyntaxError;
    document.getElementById('chart-empty').textContent=connectionError?'Cannot reach the coin database. Run python3 src/backend/server.py, then open http://127.0.0.1:8000/index.html.':error.message;
    document.getElementById('btc-change').textContent='Database connection unavailable';
    document.getElementById('workspace-clock').textContent='Terminal offline';
    document.getElementById('chart-source').textContent='Database API required';
    document.getElementById('submit-prediction').textContent='Terminal unavailable';
    document.getElementById('startup-help').hidden=false;
    document.getElementById('startup-retry').addEventListener('click',()=>location.reload());
    ['feed-retry','demo-preview','chart-pause'].forEach(id=>document.getElementById(id).disabled=true);
    document.getElementById('submit-prediction').disabled=true;document.getElementById('feed-status').textContent='UNAVAILABLE';
  }
})();
