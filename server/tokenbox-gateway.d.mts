import type { IncomingMessage, ServerResponse } from 'node:http'

export function getTokenBoxConfig(env?: NodeJS.ProcessEnv): {
  configured: boolean; key: string; modelId: string; baseUrl: string; configError: string;
  llm: {key:string;modelId:string;configured:boolean}; image: {key:string;modelId:string;configured:boolean}; toolsEnabled:boolean
}
export function usageFromResponse(usage: unknown): {inputTokens:number|null;outputTokens:number|null;totalTokens:number|null}

export function createTokenBoxHandler(options?: { env?: NodeJS.ProcessEnv; usageLog?: unknown[] }):
  (request: IncomingMessage, response: ServerResponse, pathname: string) => Promise<void>

export function imageRequestTimeout(env?: NodeJS.ProcessEnv): number
