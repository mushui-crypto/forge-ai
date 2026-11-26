import createSchema from './create.schema.json' with {type:'json'}
export {createSchema}

const id={type:'string',minLength:1,maxLength:160}
const fields=['title','description','instructions','expectedOutput','completionCriteria','groupId','beforeId']
const actions=['group.add','group.update','group.remove','task.add','task.update','task.move','task.remove','task.dependencies']

// A flat wire format keeps constrained decoding small. The domain validates each operation.
export const patchSchema={
  type:'object',additionalProperties:false,required:['planId','ops'],
  properties:{planId:id,ops:{type:'array',minItems:1,maxItems:30,items:{
    type:'object',additionalProperties:false,required:['action','id','fields','dependsOn'],
    properties:{action:{type:'string',enum:actions},id,
      fields:{type:'array',maxItems:7,items:{type:'object',additionalProperties:false,required:['name','value'],
        properties:{name:{type:'string',enum:fields},value:{type:'string',maxLength:2400}}}},
      dependsOn:{type:'array',maxItems:79,items:id}},
  }}},
}

export function decodePatchOps(raw:unknown){
  if(!Array.isArray(raw))throw Error('INVALID_PLAN_OPS')
  return raw.map(op=>{
    // In-process adapters may supply the domain command directly.
    if(!Array.isArray(op?.fields))return op
    const result:Record<string,unknown>={action:op.action,id:op.id}
    for(const field of op.fields){
      if(!fields.includes(field.name)||Object.hasOwn(result,field.name))throw Error('INVALID_PLAN_FIELD')
      result[field.name]=field.value
    }
    if(op.action==='task.dependencies')result.dependsOn=op.dependsOn
    else if(op.dependsOn.length)throw Error('UNEXPECTED_DEPENDENCIES')
    return result
  })
}
