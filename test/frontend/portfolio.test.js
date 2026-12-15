const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');

test('settled history rows show a Won or Lost prediction tag',()=>{
 const nodes=new Map();
 const node=(tag='div')=>{
  const el={tagName:tag,hidden:false,className:'',style:{},children:[],dataset:{},disabled:false,
   append(...kids){this.children.push(...kids);},
   prepend(...kids){this.children.unshift(...kids);},
   replaceChildren(...kids){this.children=kids;},
   get textContent(){return this.children.map(child=>typeof child==='string'?child:child.textContent||'').join('');},
   set textContent(value){this.children=[value];},
   addEventListener(){},setAttribute(){},querySelector:()=>node('span'),closest:()=>node('th')};
  el.firstChild=el;
  return el;
 };
 const ids=['portfolio-message','portfolio-content','portfolio-login','portfolio-refresh','portfolio-balance','portfolio-profit','portfolio-record','portfolio-rate','portfolio-pending','portfolio-exposure','portfolio-points','history-count','history-empty','history-rows','portfolio-category'];
 ids.forEach(id=>nodes.set(id,node()));
 const predictions=[
  {mode:'contest',coin:'BTC',category:'crypto',market_id:'15-1',side:'up',outcome:'up',settled_at:200,starts_at:100,ends_at:190,cost_cents:2500,payout_cents:5000,cents:50,contracts:50,strike:100,close_price:101,source:'Coinbase'},
  {mode:'contest',coin:'ETH',category:'crypto',market_id:'60-0',side:'down',outcome:'up',settled_at:300,starts_at:100,ends_at:190,cost_cents:1000,payout_cents:0,cents:40,contracts:25,strike:100,close_price:101,source:'Coinbase'},
  {mode:'contest',coin:'SOL',category:'crypto',market_id:'5-0',side:'up',settled_at:null,starts_at:100,ends_at:Date.now()/1000+60,cost_cents:500,cents:55,contracts:9,strike:100}
 ];
 const document={
  getElementById:id=>nodes.get(id),
  querySelectorAll:()=>[],
  createElement(tag){return node(tag);},
  hidden:false,
  addEventListener(){}
 };
 const window={Predict60Account:{ready:true,user:{id:1,historical_points_cents:4000},contestWallet:{remaining_cents:100},predictions,error:null},Predict60Portfolio:require('../../src/frontend/portfolio-model.js'),PredictModel:{formatPlayBadge:m=>`${m} MIN`},addEventListener(){}};
 vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../../src/frontend/portfolio.js'),'utf8'),{window,document,fetch:async()=>{throw Error('offline');},setInterval(){},Intl,Date});
 const tags=nodes.get('history-rows').children.map(row=>row.children.find(cell=>cell.children?.[0]?.className?.startsWith('play-prediction-tag')||cell.children?.[0]?.className==='badge amber').children[0]);
 assert.equal(tags[0].className,'play-prediction-tag up won');
 assert.equal(tags[0].textContent,'↑ Up · 25.00 @ 50% · Won');
 assert.equal(tags[0].children[1].className,'prediction-result won');
 assert.equal(tags[1].className,'play-prediction-tag down lost');
 assert.equal(tags[1].textContent,'↓ Down · 10.00 @ 40% · Lost');
 assert.equal(tags[1].children[1].className,'prediction-result lost');
 assert.equal(tags[2].className,'badge amber');
 assert.equal(tags[2].textContent,'Pending');
 assert.equal(nodes.get('portfolio-points').textContent,'$C 40.00');
});
