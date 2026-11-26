import createSchema from './create.schema.json' with {type:'json'}
export {createSchema}
const string={type:'string',minLength:1,maxLength:2400}
function operation(action:string,fields:Record<string,unknown>){
  const properties={action:{type:'string',enum:[action]},id:string,...fields}
  return {type:'object',additionalProperties:false,required:Object.keys(properties),properties}
}
export const patchSchema={type:'object',additionalProperties:false,required:['planId','ops'],properties:{planId:string,ops:{
  type:'array',minItems:1,maxItems:30,items:{anyOf:[
    operation('group.add',{title:string,description:string}),operation('group.update',{title:string}),operation('group.update',{description:string}),
    operation('group.remove',{}),operation('task.remove',{}),operation('task.move',{groupId:string,beforeId:{anyOf:[string,{type:'null'}]}}),
    operation('task.dependencies',{dependsOn:{type:'array',items:string,maxItems:79}}),
    ...['title','instructions','expectedOutput','completionCriteria'].map(field=>operation('task.update',{[field]:string})),
    operation('task.add',{title:string,groupId:string,instructions:string,expectedOutput:string,completionCriteria:string}),
  ]}}}}
