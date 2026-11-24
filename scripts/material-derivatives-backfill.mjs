import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPostgresPool } from '../server/src/persistence/postgres.ts'

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
if(typeof process.loadEnvFile==='function')for(const filename of ['.env','.env.postgres'])try{process.loadEnvFile(path.join(root,filename))}catch{}

function option(name,fallback){const index=process.argv.indexOf(name);return index<0?fallback:process.argv[index+1]}
const help=process.argv.includes('--help')
if(help){
  console.log('Usage: node --experimental-strip-types scripts/material-derivatives-backfill.mjs [--limit 100] [--concurrency 4] [--project ID] [--after MATERIAL_ROW_ID] [--retry-failed] [--dry-run]')
  process.exit(0)
}
const limit=Number(option('--limit','100')),concurrency=Number(option('--concurrency','4')),project=option('--project',undefined),after=option('--after','')
if(!Number.isInteger(limit)||limit<1||limit>5000||!Number.isInteger(concurrency)||concurrency<1||concurrency>16)throw new Error('Invalid batch limit or concurrency.')
const databaseUrl=process.env.DATABASE_URL??process.env.DATABASE_URL_TEST
if(!databaseUrl)throw new Error('Set DATABASE_URL or DATABASE_URL_TEST for the target database.')
const pool=createPostgresPool(databaseUrl)
try{
  const page=await pool.query(`SELECT id,project_id,material_id FROM material_metadata
    WHERE id>$1 AND storage_key IS NOT NULL AND payload->>'storageState' IN ('verified','referenced')
      AND lower(coalesce(payload->>'mediaType','')) LIKE 'image/%' AND ($2::text IS NULL OR project_id=$2)
    ORDER BY id LIMIT $3`,[after,project??null,limit+1])
  const rows=page.rows.slice(0,limit),hasMore=page.rows.length>limit
  let queued=0,errors=0,index=0
  const dryRun=process.argv.includes('--dry-run'),retryFailed=process.argv.includes('--retry-failed')
  async function pump(){while(index<rows.length){const row=rows[index++];if(dryRun)continue
    try{const result=await pool.query('SELECT enqueue_material_derivatives($1,$2,$3) queued',[row.project_id,row.material_id,retryFailed]);if(result.rows[0]?.queued)queued++}
    catch{errors++}
  }}
  await Promise.all(Array.from({length:Math.min(concurrency,rows.length||1)},pump))
  const last=rows.at(-1)?.id??null
  const states=last&&!dryRun?await pool.query(`SELECT j.state,count(*)::int count FROM material_derivative_jobs j
    WHERE EXISTS(SELECT 1 FROM unnest($1::text[],$2::text[]) AS picked(project_id,material_id)
      WHERE picked.project_id=j.project_id AND picked.material_id=j.material_id) GROUP BY j.state`,
    [rows.map(row=>row.project_id),rows.map(row=>row.material_id)]):{rows:[]}
  console.log(JSON.stringify({mode:dryRun?'dry-run':'enqueue',scanned:rows.length,queued,retryFailed,errors,nextAfter:last,hasMore,concurrency,states:states.rows}))
}finally{await pool.end()}
