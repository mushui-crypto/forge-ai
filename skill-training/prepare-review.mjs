import { createHash, randomInt, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [directory] = process.argv.slice(2);
if (!directory) throw new Error('Use <evidence-directory>.');
const read = name => readFile(join(directory, name), 'utf8');
const [baselineBytes, aBytes, bBytes] = await Promise.all(['baseline.json', 'run-a.json', 'run-b.json'].map(read));
const [baseline, a, b] = [baselineBytes, aBytes, bBytes].map(data => JSON.parse(data));
const baselineSha256 = createHash('sha256').update(baselineBytes).digest('hex');
if (a.baselineSha256 !== baselineSha256 || a.baselineSha256 !== b.baselineSha256 || a.model !== b.model || a.port !== b.port) {
  throw new Error('A/B runs do not share a baseline.');
}

const expected = baseline.inputs.flatMap(task => task.seeds.map(seed => `${task.id}/${seed}`));
const expectedB = expected.filter(key => /^(GD|GP)-/.test(key));
for (const [run, keys] of [[a, expected], [b, expectedB]]) {
  const actual = new Set(run.results.map(result => `${result.id}/${result.seed}`));
  if (run.results.length !== keys.length || actual.size !== keys.length || keys.some(key => !actual.has(key))) throw new Error('Incomplete or duplicate A/B samples.');
}
const samples = [];
const keys = {};
for (const [arm, run] of [['A', a], ['B', b]]) {
  for (const result of run.results) {
    if (result.error) throw new Error('A/B includes a transport failure.');
    const sampleId = randomUUID();
    samples.push({ sampleId, caseId: result.id, response: result.response });
    keys[sampleId] = { arm, caseId: result.id, seed: result.seed, contractPass: result.contractPass };
  }
}
for (let index = samples.length - 1; index > 0; index -= 1) {
  const other = randomInt(index + 1);
  [samples[index], samples[other]] = [samples[other], samples[index]];
}
await writeFile(join(directory, 'review-samples.json'), `${JSON.stringify(samples, null, 2)}\n`, { flag: 'wx' });
await writeFile(join(directory, 'review-key.json'), `${JSON.stringify(keys, null, 2)}\n`, { flag: 'wx' });
console.log(`Prepared ${samples.length} samples. Share review-samples.json with rubric access. Keep review-key.json with the evaluation operator.`);
