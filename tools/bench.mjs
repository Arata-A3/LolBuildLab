import fs from 'fs';
import { statGoldValues } from '../js/calc.js';
import { CHAMPION_MODELS, evaluateBuild, searchCtx } from '../js/engine.js';
const items = JSON.parse(fs.readFileSync('data/items.json','utf8'));
const champ = JSON.parse(fs.readFileSync('data/champions/belveth.json','utf8'));
const gv = statGoldValues(items);
const model = CHAMPION_MODELS.belveth;
const s = { evalMode:'auto', enemyPreset:'fighter', missing:0.5, fightTime:6, physShare:0.5, opts:{} };
const fin = items.filter(i=>i.kind==='legendary');
const ctx = searchCtx(champ, model, s, gv, 3, true);
const t=performance.now(); let n=0;
for (let a=0;a<fin.length;a++) for (let b=a+1;b<Math.min(fin.length,a+40);b++) { evaluateBuild(champ,model,[fin[a],fin[b],fin[(a+b)%fin.length],items.find(i=>i.id===3006)],s,gv,ctx); n++; }
console.log(n, ((performance.now()-t)/n*1000).toFixed(1),'us/build');
