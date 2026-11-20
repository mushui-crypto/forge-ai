import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [packageEntry, modelFile, alias, portText] = process.argv.slice(2);
const port = Number(portText);
if (!packageEntry || !modelFile || !alias || !Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('Use <node-llama-cpp/dist/index.js> <GGUF file> <model alias> <port>.');
}

const { getLlama, LlamaChatSession } = await import(pathToFileURL(resolve(packageEntry)).href);
const llama = await getLlama({ build: 'never', logLevel: 'error' });
const model = await llama.loadModel({ modelPath: resolve(modelFile) });
const context = await model.createContext({ contextSize: 8192, sequences: 3 });
const sequences = Array.from({ length: 3 }, () => context.getSequence());
let grammar;
let schemaText;

const server = createServer(async (request, response) => {
  if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
    response.writeHead(404).end();
    return;
  }
  const sequence = sequences.pop();
  if (!sequence) {
    response.writeHead(429).end();
    return;
  }
  let session;
  try {
    let text = '';
    request.setEncoding('utf8');
    for await (const chunk of request) {
      text += chunk;
      if (text.length > 128_000) throw new Error('Input limit exceeded');
    }
    const input = JSON.parse(text);
    const [system, user] = input.messages;
    if (input.model !== alias || system?.role !== 'system' || user?.role !== 'user' || input.messages.length !== 2) throw new Error('Unexpected request');
    const schema = input.response_format.json_schema.schema;
    if (JSON.stringify(schema) !== schemaText) {
      grammar = await llama.createGrammarForJsonSchema(schema);
      schemaText = JSON.stringify(schema);
    }
    session = new LlamaChatSession({ contextSequence: sequence, systemPrompt: system.content });
    const result = await session.promptWithMeta(user.content, {
      grammar, seed: input.seed, maxTokens: input.max_tokens, temperature: input.temperature, topP: input.top_p,
    });
    const output = result.responseText;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({
      model: alias,
      choices: [{ message: { content: output }, finish_reason: result.stopReason }],
      usage: {
        prompt_tokens: model.tokenize(system.content).length + model.tokenize(user.content).length,
        completion_tokens: model.tokenize(output).length,
        counting: 'tokenized message texts, excluding chat wrapper',
      },
    }));
  } catch (error) {
    console.error(error.message);
    response.writeHead(400).end();
  } finally {
    session?.dispose({ disposeSequence: false });
    sequences.push(sequence);
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Local evaluation model ${alias} · ${llama.gpu || 'CPU'} · 127.0.0.1:${port}`));
