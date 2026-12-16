import fs from 'fs';
import { statGoldValues } from '../js/calc.js';
import { CHAMPION_MODELS, evaluateBuild, powerCurves } from '../js/engine.js';
const items = JSON.parse(fs.readFileSync('data/items.json','utf8'));
const champ = JSON.parse(fs.readFileSync('data/champions/belveth.json','utf8'));
const byId = Object.fromEntries(items.map(i=>[i.id,i]));
const gv = statGoldValues(items);
console.log('gold values', gv);
const model = CHAMPION_MODELS.belveth;
const s = { evalMode:'auto', enemyPreset:'fighter', missing:0.5, fightTime:6, physShare:0.5, opts:{stacksPerMin:1.5,trueForm:true} };
for (const ids of [[], [3153,3124,3006], [3153,3124,3006,3071], [3078,3053,3006], [6672, 3091, 3006]]) {
  const r = evaluateBuild(champ, model, ids.map(i=>byId[i]), s, gv);
  console.log(ids.map(i=>byId[i].name).join('/'), 'lv', r.ctx.level, 'min', r.ctx.minute.toFixed(1), 'enemy', r.ctx.enemy,
   'burst', r.burst.toFixed(0), 'dps', r.dps.toFixed(0), 'ehp', r.ehp.toFixed(0), 'gold%', r.gold.toFixed(0),
   'AS', r.detail.attackSpeed.toFixed(2), r.detail.counts, r.detail.burstParts);
}
const pc = powerCurves(champ, model, [3153,3124,3006], s, gv, byId, {dps:1,burst:1,ehp:1});
console.log(pc.slice(0,2).map(r=>[r.order, r.area.toFixed(0), r.points.map(p=>p.spent+':'+p.dps.toFixed(0))]));
