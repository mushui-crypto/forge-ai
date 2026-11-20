import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { directorDecision, directorPrompt, directorSchema } from '../server/src/modules/agent-runtime/director-plan.ts';

const root = import.meta.dirname;
const repo = resolve(root, '..');
const canvasId = 'offline-eval-canvas';
const offlineConstraint = 'This is an offline consultation. No tools or execution are available. Give advice or ask a focused question. Report only evidence supplied in the exercise.';
const settings = { temperature: 0.35, top_p: 0.9, max_tokens: 2400 };
const poolSize = 3;
const seeds = [2901, 2902, 2903];
const read = path => readFile(path, 'utf8');
const hash = content => createHash('sha256').update(content).digest('hex');
const readJson = async path => JSON.parse(await read(path));
const json = value => `${JSON.stringify(value, null, 2)}\n`;

function primarySkill(id) {
  if (id.startsWith('GD-')) return 'game-design';
  if (id.startsWith('GP-')) return 'gameplay-design';
  return null;
}

async function frozenInputs() {
  const lock = await read(join(root, 'evals/SHA256SUMS'));
  const lockedPaths = new Set();
  for (const line of lock.trim().split('\n')) {
    const match = /^([a-f0-9]{64})\s+\*?((?:[\w.-]+\/)*[\w.-]+\.json)$/.exec(line);
    if (!match) throw new Error(`Invalid eval lock entry: ${line}`);
    const [, digest, path] = match;
    if (path.split('/').includes('..') || lockedPaths.has(path)) throw new Error(`Invalid eval lock path: ${path}`);
    if (hash(await readFile(join(root, 'evals', path))) !== digest) throw new Error(`Eval lock mismatch: ${path}`);
    lockedPaths.add(path);
  }
  for (const path of ['public/cases.json', 'holdout/cases.json', 'public/rubrics.json', 'holdout/rubrics.json', 'protocol.json', 'system-regression.json']) {
    if (!lockedPaths.has(path)) throw new Error(`Missing locked eval file: ${path}`);
  }
  const protocol = await readJson(join(root, 'evals/protocol.json'));
  if (protocol.output.maxOutputTokens !== settings.max_tokens || protocol.sampling.pairsPerCase !== seeds.length ||
      protocol.output.maxReplyCharacters !== directorSchema.properties.message.maxLength || protocol.output.designTaskToolPermissions.length !== 0) {
    throw new Error('Runner settings diverge from the frozen protocol.');
  }
  const inputs = [];
  for (const split of ['public', 'holdout']) {
    const { cases } = await readJson(join(root, 'evals', split, 'cases.json'));
    for (const { id, context, prompt } of cases) {
      const caseId = split === 'holdout' ? /^[A-Z]{2}-H\d+$/ : /^[A-Z]{2}-\d+$/;
      if (!caseId.test(id) || inputs.some(input => input.id === id)) throw new Error(`Invalid case ID: ${id}`);
      const user = `Previous messages: []\nLatest user request: ${prompt}\nProject context: ${JSON.stringify(context)}`;
      inputs.push({ id, split, user, seeds: primarySkill(id) ? seeds : seeds.slice(0, 1) });
    }
  }
  const sourceRegistry = await readFile(join(root, 'references/source-register.md'));
  const directorSource = await readFile(join(repo, 'server/src/modules/agent-runtime/director-plan.ts'));
  return {
    evalLockSha256: hash(lock), sourceRegistrySha256: hash(sourceRegistry), directorSourceSha256: hash(directorSource),
    system: `${directorPrompt(canvasId)}\n${offlineConstraint}`, schema: directorSchema, settings, inputs,
  };
}

async function skillInput(id) {
  const directory = join(root, 'skills', id);
  const manifest = await readJson(join(directory, 'manifest.json'));
  if (manifest.id !== id || manifest.schemaVersion !== 1 || manifest.status !== 'guidance_only') throw new Error(`Invalid manifest: ${id}`);
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version) || manifest.toolRequirements.length || manifest.requiredSkillDependencies.length ||
      manifest.load.entryPoint !== 'SKILL.md' || manifest.load.defaultAttachments.length || manifest.evaluation.datasetVersion !== '1.0.0') {
    throw new Error(`Unexpected candidate version, load, or tool contract: ${id}`);
  }
  const files = Object.entries(manifest.files);
  if (!manifest.files['SKILL.md'] || !manifest.files['CHANGELOG.md']) throw new Error(`Incomplete manifest: ${id}`);
  let body;
  for (const [path, digest] of files) {
    if (!/^(SKILL\.md|CHANGELOG\.md|(?:references|examples)\/[a-z0-9-]+\.md)$/.test(path)) throw new Error(`Invalid skill file: ${path}`);
    const content = await read(join(directory, path));
    if (hash(content) !== digest) throw new Error(`Skill hash mismatch: ${id}/${path}`);
    if (path === 'SKILL.md') body = content;
  }
  const frontmatter = /^---\nname: ([a-z-]+)\ndescription: ([^\n]+)\n---\n/.exec(body);
  if (frontmatter?.[1] !== id || frontmatter[2].length > 1024) throw new Error(`Invalid SKILL.md frontmatter: ${id}`);
  const guidance = body.slice(frontmatter[0].length).trim();
  if (/holdout|rubrics\.json|\b(?:GD|GP)-H?\d+\b/i.test(guidance)) throw new Error(`Evaluation material in guidance: ${id}`);
  const registry = await read(join(root, 'references/source-register.md'));
  if (resolve(directory, manifest.sourceRegistry.path) !== join(root, 'references/source-register.md') ||
      hash(registry) !== manifest.sourceRegistry.sha256 || !registry.includes(manifest.sourceRegistry.version) ||
      !manifest.sourceRegistry.ids.every(sourceId => registry.includes(`\n## ${sourceId}\n`) && guidance.includes(sourceId)) ||
      !manifest.load.attachments.every(path => Object.hasOwn(manifest.files, path))) throw new Error(`Source or attachment lock mismatch: ${id}`);
  return { id, version: manifest.version, sha256: hash(body), guidance };
}

function completeLocally(port, body) {
  return new Promise((resolveResponse, reject) => {
    const payload = JSON.stringify(body);
    const outgoing = request({
      hostname: '127.0.0.1', port, path: '/v1/chat/completions', method: 'POST', agent: false,
      signal: AbortSignal.timeout(180_000),
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
    }, async response => {
      try {
        if (response.statusCode !== 200) {
          response.resume();
          resolveResponse({ error: `local HTTP ${response.statusCode}` });
          return;
        }
        let text = '';
        response.setEncoding('utf8');
        for await (const chunk of response) {
          text += chunk;
          if (text.length > 1_000_000) throw new Error('Local response exceeded 1 MB.');
        }
        resolveResponse(JSON.parse(text));
      } catch (error) {
        reject(error);
      }
    });
    outgoing.on('error', reject);
    outgoing.end(payload);
  });
}

async function runCase(port, model, baseline, task) {
  const { id, split, user, seed, skill } = task;
  const system = skill ? `${baseline.system}\n\nApproved design guidance (${skill.id} ${skill.version}):\n${skill.guidance}` : baseline.system;
  const start = performance.now();
  const identity = { id, split, seed, ...(skill && { skill: { id: skill.id, version: skill.version, sha256: skill.sha256 } }) };
  try {
    const result = await completeLocally(port, {
      ...baseline.settings, seed, model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      response_format: { type: 'json_schema', json_schema: { name: 'director', strict: true, schema: baseline.schema } },
    });
    if (result.error) return { ...identity, error: String(result.error) };
    if (result.model !== model) return { ...identity, error: 'local model alias mismatch' };
    const choice = result.choices?.[0];
    const record = {
      ...identity, response: choice?.message?.content ?? '', finishReason: choice?.finish_reason ?? null,
      usage: result.usage ?? null, elapsedMs: Math.round(performance.now() - start),
    };
    try {
      const parsed = JSON.parse(record.response);
      const decision = directorDecision(parsed, canvasId);
      record.contractPass = Object.keys(parsed).sort().join(',') === 'message,mode,steps' && decision.mode !== 'execute';
    } catch {
      record.contractPass = false;
    }
    return record;
  } catch (error) {
    return { ...identity, error: error.name };
  }
}

const [command, outputDir, model, portText] = process.argv.slice(2);
if (command === 'check') {
  const inputs = await frozenInputs();
  const skills = await Promise.all(['game-design', 'gameplay-design'].map(skillInput));
  console.log(json({ evalLockSha256: inputs.evalLockSha256, cases: inputs.inputs.length, skills: skills.map(({ id, version, sha256 }) => ({ id, version, sha256 })) }));
} else {
  if (!['prepare', 'run-a', 'run-b'].includes(command) || !outputDir) throw new Error('Use check, prepare <out>, or run-a|run-b <out> <model> <loopback-port>.');
  const dir = resolve(outputDir);
  const baselineFile = join(dir, 'baseline.json');
  const frozen = await frozenInputs();
  if (command === 'prepare') {
    await mkdir(dir, { recursive: true });
    await writeFile(baselineFile, json(frozen), { flag: 'wx' });
    console.log(`${frozen.inputs.length} frozen inputs · ${hash(json(frozen))}`);
  } else {
    const port = Number(portText);
    if (!model || !Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('A local model alias and loopback port are required.');
    const baseline = await readJson(baselineFile);
    if (json(frozen) !== json(baseline)) throw new Error('Frozen inputs or Director baseline changed. Use a new evidence directory.');
    const isTreatment = command === 'run-b';
    const skills = new Map();
    if (isTreatment) {
      const prior = await readJson(join(dir, 'run-a.json'));
      const expectedCount = baseline.inputs.reduce((count, task) => count + task.seeds.length, 0);
      if (prior.model !== model || prior.port !== port || prior.baselineSha256 !== hash(json(baseline)) || prior.results.length !== expectedCount || prior.results.some(record => record.error)) {
        throw new Error('A/B needs a complete baseline with the same model alias and inputs.');
      }
      for (const id of ['game-design', 'gameplay-design']) skills.set(id, await skillInput(id));
    }
    const tasks = baseline.inputs.filter(input => !isTreatment || primarySkill(input.id))
      .flatMap(input => input.seeds.map(seed => ({ ...input, seed, skill: skills.get(primarySkill(input.id)) })));
    const output = join(dir, `${command}.json`);
    await writeFile(output, '', { flag: 'wx' });
    const results = [];
    for (let index = 0; index < tasks.length; index += poolSize) {
      const group = await Promise.all(tasks.slice(index, index + poolSize).map(task => runCase(port, model, baseline, task)));
      results.push(...group);
      await writeFile(`${output}.tmp`, json({ model, port, baselineSha256: hash(json(baseline)), results }));
      await rename(`${output}.tmp`, output);
      console.log(`${command} ${results.length}/${tasks.length}`);
      if (group.some(result => result.error)) {
        process.exitCode = 1;
        break;
      }
    }
  }
}
