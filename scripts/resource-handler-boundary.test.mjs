import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
import {createImportBoundaryGuard} from './lib/import-boundary.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const routerFile=path.join(root,'server/src/api/business-router.ts')
const handlerFile=path.join(root,'server/src/api/resource-handler.ts')
const guard=createImportBoundaryGuard({root,forbidden:routerFile})
const parse=(source,file)=>ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true)

test('resource handler has no monolith import or duplicate transaction/security owner',async()=>{
  const source=await readFile(handlerFile,'utf8'),ast=parse(source,handlerFile)
  assert.deepEqual(guard(source,handlerFile),[])
  const allowed=new Set(['./request-route.ts','node:crypto','node:http','pg','../modules/authorization/policy.ts','../modules/authorization/security-audit.ts','../modules/server-mode/service.ts','../persistence/postgres.ts','../modules/storage/provider.ts','../modules/storage/service.ts','../shared/keyset-cursor.ts','./business-error.ts'])
  for(const node of ast.statements)if(ts.isImportDeclaration(node)){
    assert.ok(allowed.has(node.moduleSpecifier.text),node.moduleSpecifier.text)
    if(['./request-route.ts','pg','../modules/authorization/security-audit.ts','../modules/server-mode/service.ts','../persistence/postgres.ts','../modules/storage/provider.ts'].includes(node.moduleSpecifier.text))assert.equal(node.importClause.isTypeOnly,true)
  }
  const forbidden=new Set(['withTransaction','IdentityService','AuthorizationService','SecurityAuditService','createPostgresRepositories','finishRead','authenticate','verifyCsrf','lockActiveSession','idempotency'])
  let resourceBranches=0
  const visit=node=>{
    if(ts.isCallExpression(node)||ts.isNewExpression(node)){
      const callee=node.expression,name=ts.isPropertyAccessExpression(callee)?callee.name.text:ts.isIdentifier(callee)?callee.text:''
      assert.equal(forbidden.has(name),false,`duplicate owner: ${name}`)
    }
    if(ts.isIfStatement(node)&&/^tail\[0\]===/.test(node.expression.getText(ast)))resourceBranches++
    ts.forEachChild(node,visit)
  }
  visit(ast)
  assert.equal(resourceBranches,24,'all 14 Asset and 10 Storage dispatch branches remain together')
})

test('root delegates the entire resource domain and retains shared owner and public factory',async()=>{
  const source=await readFile(routerFile,'utf8'),ast=parse(source,routerFile)
  const declarations=ast.statements.filter(ts.isFunctionDeclaration).map(node=>node.name.text)
  for(const helper of ['pageLimit','pageCursor','assetQuery'])assert.equal(declarations.includes(helper),false)
  let dispatches=0
  const visit=node=>{
    if(ts.isIfStatement(node)&&node.expression.getText(ast).startsWith("tail[0]==='assets'")){
      assert.equal(node.expression.getText(ast),"tail[0]==='assets'||tail[0]==='storage'")
      assert.ok(node.thenStatement.getText(ast).includes('handleProjectResources('));dispatches++
    }
    if(ts.isIfStatement(node))assert.equal(node.expression.getText(ast).startsWith("tail[0]==='storage'"),false)
    ts.forEachChild(node,visit)
  }
  visit(ast);assert.equal(dispatches,1)
  for(const text of ['const finishRead=','const read=async','const write=async','handleWorkspaceAssets(','function createBusinessApiHandler(','function isBusinessPath('])assert.ok(source.includes(text),text)
  const api=await readFile(path.join(root,'server/src/api/router.ts'),'utf8')
  assert.ok(api.includes("import { BusinessApiError } from './business-error.ts'"))
  const error=await readFile(path.join(root,'server/src/api/business-error.ts'),'utf8')
  assert.equal(parse(error,'business-error.ts').statements.some(ts.isImportDeclaration),false)
})

test('exact handler-to-monolith guard rejects static, dynamic and URL back edges',()=>{
  for(const source of ["import {BusinessApiError} from './business-router.ts'","export * from './business-router.ts'","await import('./business-'+'router.ts')","new URL('./business-router.ts',import.meta.url)"])assert.ok(guard(source,handlerFile).length,source)
  assert.deepEqual(guard("import {BusinessApiError} from './business-error.ts'",handlerFile),[])
})
