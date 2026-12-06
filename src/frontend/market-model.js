/** @module market-model
 * Calculate demo contract quotes, volatility, probabilities, and order-readiness guards.
 */
/* Pure demo market logic, shared by the browser and Node checks. */
(function(root) {
  const BETTING_CUTOFF_MS=5000;
  const DEFAULT_MAX_PRICE_AGE_MS=15000;
  const MAX_FUTURE_QUOTE_SKEW_MS=5000;
  const MINUTE_MS=60000;
  const HOUR_MS=3600000;
  const DAY_MS=86400000;
  const MARKET_DURATIONS=[60,15,30,5];
  const LONG_MARKET_DURATIONS=[240,720,1440];
  const PLAY_DURATIONS=[...MARKET_DURATIONS,...LONG_MARKET_DURATIONS];
  /** True when minutes is an offered short or Interval-only long play. */
  function isPlayDuration(minutes){return PLAY_DURATIONS.includes(Number(minutes));}
  /** True for multi-hour Interval-only windows that stay off the Hour grid. */
  function isLongPlay(minutes){return LONG_MARKET_DURATIONS.includes(Number(minutes));}
  /** Compact control label: `15` / `4h`. */
  function durationValueLabel(minutes){return isLongPlay(minutes)?`${minutes/60}`:String(minutes);}
  /** Unit suffix for duration controls and clocks. */
  function durationUnitLabel(minutes){return isLongPlay(minutes)?'h':'min';}
  /** Accessible duration phrase for aria labels and titles. */
  function durationPhrase(minutes){return isLongPlay(minutes)?`${minutes/60}-hour`:`${minutes}-minute`;}
  /** Format a remaining or elapsed span for countdowns and locked-interval labels. */
  function formatRemaining(ms){
    const total=Math.max(0,Math.floor(ms/1000));
    if(total>=3600){
      const hours=Math.floor(total/3600),minutes=Math.floor((total%3600)/60),seconds=total%60;
      return seconds?`${hours}h ${minutes}m ${String(seconds).padStart(2,'0')}s`:`${hours}h ${minutes}m`;
    }
    return `${Math.floor(total/60)}m ${String(total%60).padStart(2,'0')}s`;
  }
  /** Compact badge copy for tickets, history, and pending rows (`15 MIN` / `4h`). */
  function formatPlayBadge(minutes){
    return isLongPlay(minutes)?`${Number(minutes)/60}h`:`${Number(minutes)} MIN`;
  }
  /** Sub-minute plot step for short Interval history: 5s ≤15m, 10s for 30/60m; null for long/Hour-only. */
  function fineTrailStep(minutes){
    const mins=Number(minutes);
    if(!Number.isFinite(mins)||mins<=0||isLongPlay(mins)||mins>60)return null;
    return mins<=15?5000:10000;
  }
  /** Resample Coinbase-style trades into last-price buckets for Interval line density. */
  function aggregateTradeTrail(trades,startMs,endMs,stepMs){
    if(!Number.isFinite(startMs)||!Number.isFinite(endMs)||!Number.isFinite(stepMs)||stepMs<=0||endMs<startMs)return [];
    const parsed=[];
    for(const trade of trades||[]){
      if(!trade)continue;
      const raw=Number.isFinite(trade.t)?trade.t:Date.parse(trade.time);
      const price=Number(trade.price);
      if(!Number.isFinite(raw)||!Number.isFinite(price)||price<=0)continue;
      const t=Math.floor(raw/1000)*1000;
      if(t<startMs||t>endMs)continue;
      parsed.push({t,price});
    }
    parsed.sort((a,b)=>a.t-b.t||0);
    const byBucket=new Map();
    for(const point of parsed){
      const bucket=Math.floor(point.t/stepMs)*stepMs;
      if(bucket<startMs||bucket>endMs)continue;
      byBucket.set(bucket,point.price);
    }
    return [...byBucket.entries()].sort((a,b)=>a[0]-b[0]).map(([t,price])=>({t,price}));
  }
  /** Build Starts/Ends countdown copy shared by Hour cards and Interval detail. */
  function formatCountdown({status,startsAt,endsAt,now,cutoffSeconds=BETTING_CUTOFF_MS/1000}){
    if(status==='settled')return 'Interval ended';
    const queued=status==='queued';
    const boundary=queued?startsAt:endsAt;
    const seconds=Math.max(0,Math.ceil((boundary-now)/1000));
    if(!Number.isFinite(seconds))return 'Waiting for interval time';
    return `${queued?'Starts in':'Ends in'} ${formatRemaining(seconds*1000)}${!queued&&seconds<=cutoffSeconds?' · Betting closed':''}`;
  }
  /** Format game credits for shared ticket/contest readouts. */
  function formatCredits(value,{signed=false}={}){
    const absolute=Math.abs(Number(value)||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
    if(!signed)return absolute;
    const amount=Number(value)||0;
    return `${amount>0?'+':amount<0?'−':''}${absolute}`;
  }
  /** Progress through a duration window for countdown clocks (0–1 elapsed, degrees from 12 o'clock). */
  function intervalProgress(minutes,now=Date.now(),bounds=null){
    const durationMs=Number(minutes)*MINUTE_MS;
    const startsAt=Number.isFinite(bounds?.startsAt)?bounds.startsAt:Math.floor(now/durationMs)*durationMs;
    const endsAt=Number.isFinite(bounds?.endsAt)?bounds.endsAt:startsAt+durationMs;
    if(!Number.isFinite(durationMs)||durationMs<=0||!Number.isFinite(now)||!Number.isFinite(startsAt)||!Number.isFinite(endsAt)||endsAt<=startsAt){
      return {fraction:0,degrees:0,status:'queued',startsAt:NaN,endsAt:NaN,remainingMs:0};
    }
    if(now<startsAt)return {fraction:0,degrees:0,status:'queued',startsAt,endsAt,remainingMs:endsAt-startsAt};
    if(now>=endsAt)return {fraction:1,degrees:360,status:'settled',startsAt,endsAt,remainingMs:0};
    const fraction=(now-startsAt)/(endsAt-startsAt);
    return {fraction,degrees:fraction*360,status:'open',startsAt,endsAt,remainingMs:endsAt-now};
  }
  /** Compact chip countdown (`4:30`, `1h 12m`) for duration timer faces. */
  function formatTimerShort(ms){
    const total=Math.max(0,Math.floor(ms/1000));
    if(total>=3600){
      const hours=Math.floor(total/3600),minutes=Math.floor((total%3600)/60);
      return minutes?`${hours}h ${minutes}m`:`${hours}h`;
    }
    return `${Math.floor(total/60)}:${String(total%60).padStart(2,'0')}`;
  }
  const DEFAULT_STAKE_PRESETS=[10,100,1000,10000];
  /** Ticket stake chips: default ladder above 10k, otherwise scale down to the spendable balance. */
  function stakePresets(available){
    const budget=Math.floor(Math.max(0,Number(available)||0));
    if(budget>10000)return DEFAULT_STAKE_PRESETS.slice();
    if(budget<1)return [];
    const scale=budget/10000;
    const values=DEFAULT_STAKE_PRESETS.map((value,index)=>{
      if(index===DEFAULT_STAKE_PRESETS.length-1)return budget;
      return Math.max(1,Math.floor(value*scale));
    });
    return [...new Set(values)].filter(value=>value>=1&&value<=budget).sort((a,b)=>a-b);
  }
  /** Build the latest settled contest results for the HUD win/loss trend strip. */
  function recentPredictionTrend(predictions,{limit=6}={}){
    return (Array.isArray(predictions)?predictions:[])
      .filter(p=>p&&p.mode==='contest'&&p.settled_at!=null&&Number.isFinite(p.cost_cents)&&(p.outcome==='up'||p.outcome==='down')&&(p.side==='up'||p.side==='down'))
      .sort((a,b)=>(b.settled_at-a.settled_at)||(b.ends_at-a.ends_at)||String(b.id||'').localeCompare(String(a.id||'')))
      .slice(0,limit)
      .map(p=>{
        const minutes=Number(String(p.market_id||'').split('-')[0])||Math.round((p.ends_at-p.starts_at)/60);
        const won=p.outcome===p.side;
        const netCents=won?(Number(p.payout_cents)||0)-p.cost_cents:-p.cost_cents;
        return {
          id:p.id,coin:p.coin,side:p.side,minutes,won,netCents,
          interval:isPlayDuration(minutes)?`${durationValueLabel(minutes)}${isLongPlay(minutes)?'h':'m'}`:`${minutes}m`,
          amount:formatCredits(netCents/100,{signed:true}),
        };
      });
  }
  let plotCache={key:'',value:null};
  const markets = [
    {id:'60-0',minutes:60,start:'17:00',end:'18:00',status:'open',strike:67450,up:68,remaining:'17m 48s'},
    {id:'30-0',minutes:30,start:'17:00',end:'17:30',status:'settled',strike:67450,close:67512,up:54},
    {id:'30-1',minutes:30,start:'17:30',end:'18:00',status:'open',strike:67500,up:58,remaining:'17m 48s'},
    {id:'15-0',minutes:15,start:'17:00',end:'17:15',status:'settled',strike:67450,close:67440,up:49},
    {id:'15-1',minutes:15,start:'17:15',end:'17:30',status:'settled',strike:67440,close:67500,up:57},
    {id:'15-2',minutes:15,start:'17:30',end:'17:45',status:'open',strike:67500,up:62,remaining:'2m 48s'},
    {id:'15-3',minutes:15,start:'17:45',end:'18:00',status:'queued',strike:null,up:null},
    ...Array.from({length:12},(_,index)=>({id:`5-${index}`,minutes:5,start:`17:${String(index*5).padStart(2,'0')}`,end:index===11?'18:00':`17:${String((index+1)*5).padStart(2,'0')}`,status:'queued',strike:null,up:50}))
  ];
  /** Validate market state, side, budget, and balance before calculating fractional shares and rounded payout. */ function quote(market,side,budget,balance) {
    const cents = side === 'up' ? market.up : 100-market.up;
    if (market.status !== 'open' || !Number.isFinite(market.strike) || !['up','down'].includes(side) || !Number.isFinite(budget) || !Number.isFinite(balance) || budget<1 || budget>balance || !Number.isInteger(cents) || cents<=0 || cents>=100) return null;
    const costCents=Math.ceil(budget*100-1e-7);
    if(costCents>Math.round(balance*100))return null;
    const contracts=costCents/cents,payoutCents=Math.ceil(costCents*100/cents);
    return {cents,contracts,cost:costCents/100,payout:payoutCents/100,profit:(payoutCents-costCents)/100};
  }
  // Fast/slow EWMA variance over the trailing 24 hours, with zero log drift.
  /** Estimate fast/slow EWMA minute volatility from consecutive closed candles in the trailing day. */ function minuteVolatility(candles,now) {
    const closed=[...new Map(candles.filter(c=>Array.isArray(c)&&Number.isFinite(c[0])&&Number.isFinite(c[4])&&c[4]>0&&c[0]*1000>=now-86400000&&c[0]*1000+60000<=now).map(c=>[c[0],c])).values()].sort((a,b)=>a[0]-b[0]);
    let fast=null,slow=null;
    for(let i=1;i<closed.length;i++)if(closed[i][0]-closed[i-1][0]===60){
      const square=Math.log(closed[i][4]/closed[i-1][4])**2;
      fast=fast===null?square:2**(-1/10)*fast+(1-2**(-1/10))*square;
      slow=slow===null?square:2**(-1/60)*slow+(1-2**(-1/60))*square;
    }
    return fast===null?NaN:Math.sqrt(Math.max(1e-12,.5*fast+.5*slow));
  }
  /** Approximate the standard normal cumulative distribution for probability estimation. */ function normalCDF(z){
    if(z===0)return .5;
    const x=Math.abs(z),t=1/(1+.2316419*x);
    const tail=Math.exp(-x*x/2)/Math.sqrt(2*Math.PI)*t*(.319381530+t*(-.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));
    return z>0?1-tail:tail;
  }
  /** Apply optional logistic calibration to a bounded raw probability. */ function calibratedProbability(p,calibration){
    if(!calibration)return p;
    p=Math.max(1e-9,Math.min(1-1e-9,p));
    const x=calibration.slope*Math.log(p/(1-p))+calibration.intercept;
    return 1/(1+Math.exp(-Math.max(-700,Math.min(700,x))));
  }
  /** Return settled, baseline, or live estimated direction probabilities; reject unsupported price/time inputs. */ function estimateChances(market,spot,now,volatility=.0001) {
    if(market.status==='settled') {
      if(!Number.isFinite(market.strike)||!Number.isFinite(market.close))return null;
      const up=market.close>=market.strike?100:0;return {up,down:100-up,label:'RESULT'};
    }
    if(market.status==='queued')return {up:50,down:50,label:'BASELINE'};
    // Reject invalid order state before any monetary arithmetic.
    if(market.status!=='open'||!Number.isFinite(market.strike)||market.strike<=0||!Number.isFinite(spot)||spot<=0||!Number.isFinite(now)||!Number.isFinite(market.endsAt)||market.endsAt<=now||!Number.isFinite(volatility)||volatility<=0)return null;
    const uncertainty=volatility*Math.sqrt(Math.max(1/60,(market.endsAt-now)/60000));
    const z=Math.log(spot/market.strike)/uncertainty;
    const calibration=model.calibrations?.[model.coin?.symbol];
    const up=Math.max(1,Math.min(99,Math.round(100*calibratedProbability(normalCDF(z),calibration))));
    return {up,down:100-up,label:'ESTIMATE'};
  }
  /** Explain whether current feed, history, quote, and interval state permit placing a prediction. */ function dataStatus(model,market,now=Date.now(),{allowLocked=false}={}) {
    if(model.isHistorical)return {ready:false,reason:'Historical market',age:null};
    if(model.coin?.feed==='oilpriceapi'&&model.feedMode!=='demo')return {ready:false,reason:'Spot assessments lack hourly benchmarks',age:Number.isFinite(model.priceUpdatedAt)?Math.max(0,Math.floor((now-model.priceUpdatedAt)/1000)):null};
    // Synthetic preview values are never eligible for executable predictions.
    if(model.feedMode==='demo')return {ready:false,reason:'Synthetic preview only',age:null};
    const age=Number.isFinite(model.priceUpdatedAt)&&model.priceUpdatedAt>0?Math.max(0,Math.floor((now-model.priceUpdatedAt)/1000)):null;
    if(model.paused)return {ready:false,reason:'Chart paused',age};
    if(model.feedConnection!=='connected')return {ready:false,reason:'Price feed disconnected',age};
    if(age===null||!Number.isFinite(model.spot)||model.spot<=0)return {ready:false,reason:'Waiting for live price',age};
    if(now-model.priceUpdatedAt>(model.coin?.maxPriceAgeMs||DEFAULT_MAX_PRICE_AGE_MS)||model.priceUpdatedAt>now+MAX_FUTURE_QUOTE_SKEW_MS)return {ready:false,reason:'Price feed stale',age};
    if(model.historyStatus==='error')return {ready:false,reason:'Benchmark history unavailable',age};
    if(model.pricingHistoryStatus==='error')return {ready:false,reason:'Odds history unavailable · reconnect',age};
    if(model.pricingHistoryStatus==='loading')return {ready:false,reason:'Loading odds history',age};
    if(!Number.isFinite(market.strike)||market.strike<=0)return {ready:false,reason:'Opening benchmark unavailable',age};
    if(!model.quoteReady||!Number.isInteger(market.up))return {ready:false,reason:'Purchase quote unavailable',age};
    // Reject invalid order state before any monetary arithmetic.
    if(market.status!=='open'||!Number.isFinite(market.endsAt)||now>=market.endsAt)return {ready:false,reason:'Market closed',age};
    if(!allowLocked&&now>=market.endsAt-BETTING_CUTOFF_MS)return {ready:false,reason:'Betting closed · final 5 seconds',age};
    return {ready:true,reason:'Ready',age};
  }
  /** Validate server purchase quote configuration before enabling model quotes. */ function configure(config){
    if(!config||!markets.every(m=>Number.isInteger(config.quotes?.[m.id])&&config.quotes[m.id]>0&&config.quotes[m.id]<100))throw Error('Invalid purchase quote configuration.');
    markets.forEach(m=>{m.up=config.quotes[m.id];});model.quoteReady=true;model.settlement=config.settlement;model.calibrations=config.calibrations||{};
  }
  /** Resolve equal or rising benchmark values as Up and falling values as Down. */ function outcome(start,close) { return close >= start ? 'up' : 'down'; }
  /** Build adjacent UTC intervals, including neighbors across an hour or day boundary. */
  function adjacentMarkets(minutes,anchor,now,candles=[]){
    const duration=minutes*60000,start=Math.floor(anchor/duration)*duration;
    const closes=new Map(candles.filter(c=>Array.isArray(c)&&Number.isFinite(c[4])&&c[4]>0&&c[0]*1000+60000<=now).map(c=>[c[0]*1000+60000,c[4]]));
    const period=minutes>=240?DAY_MS:HOUR_MS;
    const /** Format the interval's UTC hour and minute. */ time=t=>new Date(t).toISOString().slice(11,16);
    return [-1,0,1].map((offset)=>{
      const startsAt=start+offset*duration,endsAt=startsAt+duration;
      const status=now>=endsAt?'settled':now>=startsAt?'open':'queued';
      const index=Math.floor(((startsAt%period)+period)%period/duration);
      return {id:`${minutes}-${index}`,minutes,startsAt,endsAt,start:time(startsAt),end:time(endsAt),status,
        strike:status==='queued'?null:closes.get(startsAt)??null,close:status==='settled'?(closes.get(endsAt)??null):null,up:50};
    });
  }
  /** Combine minute history with observed one-second prices and align the live edge to display time. */
  function minutePlot(candles,start,end,now,live=null,secondPoints=[],benchmarks=null){
    const lastCandle=candles?.length?candles[candles.length-1]:null;
    const lastSecond=secondPoints?.length?secondPoints[secondPoints.length-1]:null;
    const cacheKey=[start,end,Math.floor(now/1000),candles?.length||0,lastCandle?.[0],lastCandle?.[4],
      secondPoints?.length||0,lastSecond?.t,lastSecond?.price,live?.t,live?.price,benchmarks?.strike,benchmarks?.close].join('|');
    if(plotCache.key===cacheKey)return plotCache.value;
    const byMinute=new Map();
    for(const c of candles){
      if(!Array.isArray(c)||c.length<5||!Number.isFinite(c[0]))continue;
      const t=c[0]*1000;
      // Exclude history outside this interval before validating OHLC values.
      if(!(t>=start-60000&&t<end&&t+60000<=now)||c[0]%60!==0)continue;
      if(!Number.isFinite(c[1])||!Number.isFinite(c[2])||!Number.isFinite(c[3])||!Number.isFinite(c[4])
          ||c[1]<=0||c[2]<=0||c[3]<=0||c[4]<=0
          ||c[1]>Math.min(c[3],c[4])||c[2]<Math.max(c[3],c[4]))continue;
      byMinute.set(c[0],c);
    }
    const rows=[...byMinute.values()].sort((a,b)=>a[0]-b[0]);
    const bars=rows.filter(c=>c[0]*1000>=start),closes=rows.map(c=>({t:c[0]*1000+60000,price:c[4]}));
    const bySecond=new Map(),lastTime=Math.min(now,end);
    for(const p of secondPoints||[]){
      if(p&&Number.isFinite(p.t)&&p.t%1000===0&&Number.isFinite(p.price)&&p.price>0&&p.t>=start&&p.t<=lastTime){
        bySecond.set(p.t,{t:p.t,price:p.price});
      }
    }
    const recorded=[...bySecond.values()];
    // Final minute closes remain authoritative at settlement boundaries. Loading
    // those closes never discards the second-by-second observations in between.
    const byTime=new Map(closes.map(p=>[p.t,p]));
    for(const point of recorded){
      if((point.t!==start&&point.t!==end)||!byTime.has(point.t))byTime.set(point.t,point);
    }
    const samples=[...byTime.values()].sort((a,b)=>a.t-b.t);
    const lastClose=closes.at(-1);
    if(now>=start&&now<end&&live&&Number.isFinite(live.price)&&live.price>0&&Number.isFinite(live.t)&&live.t>=start-MINUTE_MS&&live.t<=now+MAX_FUTURE_QUOTE_SKEW_MS&&(!lastClose||now>lastClose.t)){
      // Quote timestamps are observations, not the playhead. Small provider clock
      // differences and gaps between trades must not pull the live edge backwards.
      const price=!lastClose||live.t>lastClose.t?live.price:lastClose.price;
      if(samples.at(-1)?.t===now)samples.pop();
      samples.push({t:now,price});
    }
    const strike=Number.isFinite(benchmarks?.strike)&&benchmarks.strike>0?benchmarks.strike:null;
    const close=Number.isFinite(benchmarks?.close)&&benchmarks.close>0?benchmarks.close:null;
    // Pin visible endpoints to the same benchmarks the card settles against.
    if(strike!=null){
      const index=samples.findIndex(p=>p.t===start);
      if(index>=0)samples[index]={t:start,price:strike};
      else samples.push({t:start,price:strike});
    }
    if(close!=null&&now>=end){
      const index=samples.findIndex(p=>p.t===end);
      if(index>=0)samples[index]={t:end,price:close};
      else samples.push({t:end,price:close});
    }
    if(strike!=null||close!=null)samples.sort((a,b)=>a.t-b.t);
    let low=Infinity,high=-Infinity;
    for(const c of bars){low=Math.min(low,c[1]);high=Math.max(high,c[2]);}
    for(const p of samples){low=Math.min(low,p.price);high=Math.max(high,p.price);}
    if(strike!=null){low=Math.min(low,strike);high=Math.max(high,strike);}
    if(close!=null){low=Math.min(low,close);high=Math.max(high,close);}
    if(low===Infinity){
      const empty={line:'',up:'',down:'',tip:null,count:0,secondCount:0,samples:[],guides:[]};
      plotCache={key:cacheKey,value:empty};
      return empty;
    }
    const pad=Math.max((high-low)*.08,high*.000001);low-=pad;high+=pad;
    const /** Project a timestamp onto the interval's horizontal axis. */ x=t=>(t-start)/(end-start)*1000;
    const /** Project a price using the range of recorded minute highs and lows. */ y=p=>116-(p-low)/(high-low)*102;
    const /** Format an SVG coordinate pair without changing the source values. */ xy=(t,p)=>`${x(t).toFixed(3)},${y(p).toFixed(3)}`;
    // Use the history's minute cadence for continuity, including observed seconds.
    // Navigation and delayed browser timers can skip recordings without missing
    // market history. Longer outages still split unless minute closes backfill them.
    const line=samples.map((p,i)=>`${i&&p.t-samples[i-1].t<=60000?'L':'M'}${xy(p.t,p.price)}`).join(' ');
    const paths={up:'',down:''},half=60000/(end-start)*1000*.36;
    for(const c of bars){
      const center=x(c[0]*1000+30000),open=y(c[3]),closeY=y(c[4]),top=Math.min(open,closeY),height=Math.max(.8,Math.abs(open-closeY));
      paths[c[4]>=c[3]?'up':'down']+=`M${center.toFixed(3)},${y(c[2]).toFixed(3)}V${y(c[1]).toFixed(3)} M${(center-half).toFixed(3)},${top.toFixed(3)}h${(half*2).toFixed(3)}v${height.toFixed(3)}h${(-half*2).toFixed(3)}Z `;
    }
    const guides=[];
    if(strike!=null)guides.push({kind:'start',price:strike,y:y(strike),path:`M0,${y(strike).toFixed(3)}H1000`});
    if(close!=null&&now>=end)guides.push({kind:'close',price:close,y:y(close),path:`M0,${y(close).toFixed(3)}H1000`});
    const last=samples.at(-1);
    const value={line,...paths,tip:last?{x:x(last.t),y:y(last.price),price:last.price}:null,low,high,count:bars.length,secondCount:recorded.length,samples,guides,start,end};
    plotCache={key:cacheKey,value};
    return value;
  }
  /** Shared settlement open/close for overview and detail cards. */
  function settlementBenchmarks(market){
    return {strike:Number.isFinite(market.strike)?market.strike:null,close:Number.isFinite(market.close)?market.close:null};
  }
  const model={markets,quote,outcome,estimateChances,minuteVolatility,normalCDF,calibratedProbability,dataStatus,configure,adjacentMarkets,minutePlot,settlementBenchmarks,
    formatRemaining,formatCountdown,formatCredits,formatPlayBadge,formatTimerShort,intervalProgress,stakePresets,DEFAULT_STAKE_PRESETS,fineTrailStep,aggregateTradeTrail,recentPredictionTrend,isPlayDuration,isLongPlay,durationValueLabel,durationUnitLabel,durationPhrase,
    BETTING_CUTOFF_MS,DEFAULT_MAX_PRICE_AGE_MS,MAX_FUTURE_QUOTE_SKEW_MS,MINUTE_MS,HOUR_MS,DAY_MS,MARKET_DURATIONS,LONG_MARKET_DURATIONS,PLAY_DURATIONS,
    quoteReady:false,initialBalance:10000,spot:67528.50,coin:typeof window!=='undefined'?window.PredictCoins.available[0]:null};
  if (typeof module !== 'undefined' && module.exports) module.exports=model;
  else root.PredictModel=model;
})(typeof globalThis!=='undefined'?globalThis:this);
