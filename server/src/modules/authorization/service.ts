import type { Pool } from 'pg'
import { authorizeCanvasObjectUpsert, authorizeProject, authorizeScopedResource, can, type ProjectAction, type ProjectRole } from './policy.ts'

/** C3 role policy facade. Role decisions remain centralized in policy.ts. */
export class PermissionPolicy {
  allows(role:ProjectRole,action:ProjectAction):boolean{return can(role,action)}
}

/** Resolves the user's active membership and role from the database. */
export class ProjectAccessResolver {
  resolve(pool:Pick<Pool,'query'>,userId:string,projectId:string,action:ProjectAction,holdForWrite=false):Promise<ProjectRole>{return authorizeProject(pool,userId,projectId,action,holdForWrite)}
}

/** Resolves nested IDs inside their owning project and parent resource. */
export class ResourceOwnershipResolver {
  belongsToProject(pool:Pick<Pool,'query'>,projectId:string,resource:Parameters<typeof authorizeScopedResource>[2],id:string,parentId?:string):Promise<boolean>{return authorizeScopedResource(pool,projectId,resource,id,parentId)}
  mayUpsertCanvasObject(pool:Pick<Pool,'query'>,projectId:string,documentId:string,objectId:string):Promise<boolean>{return authorizeCanvasObjectUpsert(pool,projectId,documentId,objectId)}
}

/** C4 entry point for the existing C3 policy and resource-scope checks. */
export class AuthorizationService {
  readonly permissions=new PermissionPolicy()
  readonly projects=new ProjectAccessResolver()
  readonly resources=new ResourceOwnershipResolver()
  authorizeProject(pool:Pick<Pool,'query'>,userId:string,projectId:string,action:ProjectAction,holdForWrite=false):Promise<ProjectRole>{return this.projects.resolve(pool,userId,projectId,action,holdForWrite)}
  authorizeResource(pool:Pick<Pool,'query'>,projectId:string,resource:Parameters<typeof authorizeScopedResource>[2],id:string,parentId?:string):Promise<boolean>{return this.resources.belongsToProject(pool,projectId,resource,id,parentId)}
  authorizeCanvasObjectUpsert(pool:Pick<Pool,'query'>,projectId:string,documentId:string,id:string):Promise<boolean>{return this.resources.mayUpsertCanvasObject(pool,projectId,documentId,id)}
}
