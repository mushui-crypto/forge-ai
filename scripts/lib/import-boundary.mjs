import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import ts from 'typescript'

// Reuses the export guard: finite string/URL evaluation and lexical binding checks.
// This is a regression boundary, not a sandbox or whole-program analyzer.
export function createImportBoundaryGuard({root,forbidden,globals}){
const config=ts.readConfigFile(path.join(root,'tsconfig.json'),ts.sys.readFile)
const options=ts.parseJsonConfigFileContent(config.config,ts.sys,root).options
return function violations(source,file,pure=false){
  // Repository files are ESM; preserve that lexical scope for standalone probes.
  const ast=ts.createSourceFile(file,source+'\nexport {}',ts.ScriptTarget.Latest,true)
  // A single-file checker supplies lexical bindings, without loading domain or
  // platform libraries. This is a narrow regression gate, not a JS sandbox.
  const host=ts.createCompilerHost({noLib:true,noResolve:true})
  host.getSourceFile=name=>name===file?ast:undefined
  const checker=ts.createProgram([file],{noLib:true,noResolve:true},host).getTypeChecker()
  const errors=[]
  const unwrap=node=>{
    while(node&&(ts.isParenthesizedExpression(node)||ts.isAsExpression(node)||ts.isTypeAssertionExpression(node)||ts.isNonNullExpression(node)||ts.isSatisfiesExpression(node)))node=node.expression
    return node
  }
  function symbol(node){
    return ts.isShorthandPropertyAssignment(node.parent)?checker.getShorthandAssignmentValueSymbol(node.parent):checker.getSymbolAtLocation(node)
  }
  const bound=node=>!!symbol(node)?.declarations?.some(d=>d.getSourceFile()===ast)
  function value(raw,seen=new Set()){
    const node=unwrap(raw)
    if(!node||seen.has(node)||seen.size>20)return undefined
    const next=new Set([...seen,node])
    if(ts.isStringLiteralLike(node))return node.text
    if(ts.isIdentifier(node)){
      const declaration=symbol(node)?.valueDeclaration
      if(declaration&&ts.isVariableDeclaration(declaration)&&ts.isVariableDeclarationList(declaration.parent)&&(declaration.parent.flags&ts.NodeFlags.Const)){
        const initial=value(declaration.initializer,next)
        // const freezes a binding, not a URL object. Only primitive strings can
        // cross variable references; object mutation/escape needs no dataflow.
        return typeof initial==='string'?initial:undefined
      }
    }
    if(ts.isBinaryExpression(node)&&node.operatorToken.kind===ts.SyntaxKind.PlusToken){
      const left=value(node.left,next),right=value(node.right,next)
      if(typeof left==='string'&&typeof right==='string')return left+right
    }
    if(ts.isTemplateExpression(node)){
      let text=node.head.text
      for(const span of node.templateSpans){const part=value(span.expression,next);if(typeof part!=='string')return undefined;text+=part+span.literal.text}
      return text
    }
    if(ts.isPropertyAccessExpression(node)&&node.name.text==='url'&&ts.isMetaProperty(node.expression)&&node.expression.keywordToken===ts.SyntaxKind.ImportKeyword)return pathToFileURL(file).href
    if(ts.isNewExpression(node)&&ts.isIdentifier(unwrap(node.expression))&&unwrap(node.expression).text==='URL'&&!bound(unwrap(node.expression))){
      const input=value(node.arguments?.[0],next),base=value(node.arguments?.[1],next)
      if(typeof input==='string'&&(node.arguments?.length===1||typeof base==='string'||base instanceof URL)){
        try{return new URL(input,base)}catch{return undefined}
      }
    }
    return undefined
  }
  function edge(expression,urlOnly=false){
    const input=value(expression)
    if(input===undefined){
      if(!urlOnly)errors.push('unresolved module reference: use a static string/const string or direct URL expression; URL variables require review')
      return
    }
    let target
    try{
      if(input instanceof URL||/^[a-z][a-z\d+.-]*:/i.test(input)){
        const url=input instanceof URL?input:new URL(input)
        if(url.protocol!=='file:')return
        target=fileURLToPath(url)
      }else if(!urlOnly){
        // Node file module identities may carry query/fragment suffixes; they
        // still evaluate the same file and must not bypass an exact-file gate.
        const specifier=input.startsWith('.')||path.isAbsolute(input)
          ?fileURLToPath(new URL(input,pathToFileURL(file)))
          :input.startsWith('@/')?input.split(/[?#]/,1)[0]:input
        const resolved=ts.resolveModuleName(specifier,file,options,ts.sys).resolvedModule?.resolvedFileName
        target=resolved??(specifier.startsWith('@/')?path.join(root,'src',specifier.slice(2)):path.resolve(path.dirname(file),specifier))
      }
    }catch{errors.push('invalid file module URL');return}
    if(target&&(target===forbidden||target.startsWith(forbidden+path.sep)))errors.push(String(input))
  }
  function access(raw){
    const node=unwrap(raw)
    if(ts.isIdentifier(node))return {root:node,parts:[]}
    if(ts.isPropertyAccessExpression(node)||ts.isElementAccessExpression(node)){
      const base=access(node.expression)
      if(!base)return undefined
      const key=ts.isPropertyAccessExpression(node)?node.name.text:value(node.argumentExpression)
      return {root:base.root,parts:[...base.parts,typeof key==='string'?key:'<computed>']}
    }
  }
  function reference(node){
    const parent=node.parent
    if((ts.isPropertyAccessExpression(parent)&&parent.name===node)||
      ((ts.isPropertyAssignment(parent)||ts.isMethodDeclaration(parent)||ts.isPropertySignature(parent)||ts.isPropertyDeclaration(parent))&&parent.name===node&&!ts.isComputedPropertyName(parent.name)))return false
    return true
  }
  function inspect(node){
    if(!pure){
      if((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))&&node.moduleSpecifier)edge(node.moduleSpecifier)
      if(ts.isExternalModuleReference(node))edge(node.expression)
      if(ts.isImportTypeNode(node)&&ts.isLiteralTypeNode(node.argument))edge(node.argument.literal)
      if(ts.isCallExpression(node)&&(node.expression.kind===ts.SyntaxKind.ImportKeyword||(ts.isIdentifier(unwrap(node.expression))&&unwrap(node.expression).text==='require'&&!bound(unwrap(node.expression)))))edge(node.arguments[0])
      if(ts.isNewExpression(node)&&ts.isIdentifier(unwrap(node.expression))&&unwrap(node.expression).text==='URL'&&!bound(unwrap(node.expression))){
        const resolved=value(node)
        if(resolved instanceof URL)edge(node,true)
        // Unknown file-relative URLs need review; ordinary runtime network URL
        // construction is outside this module-edge gate. import(variable) above
        // always fails closed, including when the variable holds an unknown URL.
        else {
          const base=value(node.arguments?.[1])
          if(base instanceof URL?base.protocol==='file:':typeof base==='string'&&base.startsWith('file:'))errors.push('unresolved file URL reference')
        }
      }
    }else{
      if(ts.isImportDeclaration(node)||ts.isImportEqualsDeclaration(node)||ts.isImportTypeNode(node)||(ts.isExportDeclaration(node)&&node.moduleSpecifier))errors.push('module dependency')
      if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword)errors.push('dynamic dependency')
      if(ts.isIdentifier(node)&&reference(node)&&!bound(node)){
        let outer=node
        while(outer.parent&&(
          ((ts.isPropertyAccessExpression(outer.parent)||ts.isElementAccessExpression(outer.parent))&&outer.parent.expression===outer)||
          (unwrap(outer.parent)===unwrap(outer)&&outer.parent!==ast)
        ))outer=outer.parent
        const chain=access(outer)
        let name=node.text,parts=chain?.parts??[]
        if(name==='globalThis'){name=parts[0];parts=parts.slice(1)}
        // Some pure contracts need Number(value), without allowing Number to
        // escape as an unchecked namespace alias.
        if(!parts.length&&ts.isCallExpression(outer.parent)&&unwrap(outer.parent.expression)===unwrap(outer)&&globals.get(name)?.includes('()'))parts=['()']
        if(!globals.has(name)||((parts.length||globals.get(name).length)&&!globals.get(name).includes(parts.join('.'))))errors.push(`unapproved global/API: ${name}.${parts.join('.')}`)
      }
    }
    ts.forEachChild(node,inspect)
  }
  inspect(ast)
  return errors
}

}
