import test from 'node:test';import assert from 'node:assert/strict';
const m=await import('../src/game/paradigms.ts');
test('library covers common paradigms and matches briefs',()=>{assert.ok(m.GAME_PARADIGMS.length>=12);assert.equal(m.matchParadigms('做一个像素风横版跳跃游戏')[0].id,'platformer');assert.equal(m.matchParadigms('做个肉鸽卡牌')[0].id,'roguelike-card')});
test('vague briefs and five-round flow converge at anchor',()=>{assert.equal(m.isVagueBrief('做个好玩的游戏'),true);let flow=m.createThinkingFlow();assert.equal(flow.length,4);assert.equal(flow[1].status,'pending');flow=m.confirmAnchor(flow);assert.equal(flow[1].status,'completed');assert.equal(flow[2].status,'running')});
test('vague briefs always receive default recommendations',()=>{const rows=m.matchParadigms('做个好玩的游戏');assert.deepEqual(rows.map(row=>row.id),['platformer','topdown-collect','bullet-heaven'])});
