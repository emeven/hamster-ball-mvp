// Run at repository root. Only re-simulate the sample course. No edits to source logs.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const {createState, step} = await import(pathToFileURL(resolve('packages/shared/src/runner/sim/index.mjs')));
for (const file of process.argv.slice(2)) {
  const read = r => JSON.parse(readFileSync(file.replace(/A\.json$/,r+'.json')));
  const a=read('A'), b=read('B');
  if (a.state?.mode!=='sample' || !['won','lost'].includes(a.state.status)) continue;
  const local=[a,b].flatMap(r=>r.inputs.filter(i=>i.role===r.info.role && i.sentAt!=null));
  const key=i=>i.role+i.seq;
  function run(edits={}) {
    const inputs=local.filter(i=>['executed','buffered'].includes(i.status)||key(i) in edits)
      .map(i=>({...i,at:edits[key(i)]??i.effectiveAt??i.at})).sort((x,y)=>x.at-y.at);
    const s=createState('sample'), hits=[];
    for(let n=1;n<=1200&&s.status==='running';n++){
      const end=n*(1000/60), batch=[];
      while(inputs.length && inputs[0].at<=end) batch.push(inputs.shift());
      for(const e of step(s,end-s.t,batch)) if(e.type==='hit') hits.push([e.at,e.obstacle,n]);
    }
    return {hp:s.hp,hits};
  }
  const original=run(), actual=a.events.filter(e=>e.type==='hit');
  const match=original.hp===a.state.hp && original.hits.length===actual.length &&
    actual.every((e,i)=>Math.abs(e.at-original.hits[i][0])<1e-5 && e.obstacle===original.hits[i][1]);
  const restore={};
  for (const i of local) if(i.status==='rejected')restore[key(i)]=i.at;
  const a1=local.find(i=>key(i)==='A1')?.at;
  const edge=actual[0], jump=a.events.filter(e=>e.type==='jump'&&e.at<=edge?.at).at(-1);
  const age=jump?edge.at-jump.at:null, u=age/750;
  const y=edge?.kind==='low'?(age==null || age>750 ? 0 : 4*u*(1-u)):null;
  console.log(JSON.stringify({file,match,original,y,restore,admitRejected:run(restore),
    restoreA1:run({A1:a1}),planB1:run({B1:4900}),planB2:run({B2:8500}),
    both:run({A1:a1,B2:8500}),planA3:run({A3:8400}),planA3B2:run({A3:8400,B2:8500}),planB2AndAdmit:run({...restore,B2:8500}),
    historicalB2:run({B2:8792.82}),early:run({B2:8676}),late:run({B2:8677})}));
}
