import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const readJson = async name => JSON.parse(await readFile(new URL(name, import.meta.url), 'utf8'));
const [{ cases }, { cases: rubrics }] = await Promise.all([readJson('./public/cases.json'), readJson('./public/rubrics.json')]);

test('GP-01 fixed input traces replay to the frozen states', () => {
  const { context: { facts } } = cases.find(entry => entry.id === 'GP-01');
  const { knownAnswers } = rubrics.find(entry => entry.id === 'GP-01');
  assert.deepEqual(facts.phaseOrder, ['switch', 'depart', 'arrive']);
  assert.equal(facts.capacity, 1);

  for (const input of facts.inputTraces) {
    const timeline = [];
    const waiting = [...facts.simultaneousPriority];
    const delivered = [];
    let exit = facts.initialExit;
    let center = null;
    let outcome = 'active';
    for (let tick = facts.initialTick + 1; tick <= facts.tickLimit && outcome === 'active'; tick += 1) {
      if (input.switchAtTicks.includes(tick)) exit = facts.exits.find(candidate => candidate !== exit);
      if (center !== null) {
        if (facts.crates[center].destination === exit) delivered.push(center);
        else outcome = 'wrong-destination';
        center = null;
      }
      if (outcome === 'active') {
        center = waiting.shift() ?? null;
        if (delivered.length === Object.keys(facts.crates).length) outcome = 'success';
        else if (tick === facts.tickLimit) outcome = 'timeout';
      }
      timeline.push({ tick, exit, center, waiting: [...waiting], delivered: [...delivered], outcome });
    }
    assert.deepEqual(timeline, knownAnswers[input.id], input.id);
  }
});

test('GB-01 enumerates all five-round outcomes and verifies each price breakpoint', () => {
  const { context: { facts } } = cases.find(entry => entry.id === 'GB-01');
  const { knownAnswers } = rubrics.find(entry => entry.id === 'GB-01');
  const { rounds, winProbability, winGold, loseGold, price } = facts;
  const goldOutcomes = Array.from({ length: 2 ** rounds }, (_, sequence) => {
    const wins = sequence.toString(2).split('1').length - 1;
    return { gold: wins * winGold + (rounds - wins) * loseGold, probability: winProbability ** wins * (1 - winProbability) ** (rounds - wins) };
  });
  const affordableAt = cost => goldOutcomes.filter(outcome => outcome.gold >= cost).reduce((sum, outcome) => sum + outcome.probability, 0);
  assert.equal(affordableAt(price), knownAnswers.current.affordableProbability);
  const next = knownAnswers.nextThreshold;
  for (let cost = next.minPrice; cost <= next.maxPrice; cost += 1) assert.equal(affordableAt(cost), next.affordableProbability);
  const possiblePrices = Array.from({ length: rounds * winGold + 1 }, (_, index) => index + 1);
  const attainable = possiblePrices.map(affordableAt).some(probability => probability >= 0.6 && probability <= 0.75);
  assert.equal(attainable, knownAnswers.integerPriceCanMeetTarget);
});
