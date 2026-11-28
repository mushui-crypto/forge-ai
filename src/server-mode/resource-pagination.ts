/** Route epochs own invalidation; each resource owns one in-flight page. */
export function createResourcePagination() {
  let pending: {epoch:number; cursor:string} | null = null
  return async function loadPage<T>(options: {
    cursor:string|null; epoch:number; currentEpoch:()=>number
    read:(cursor:string)=>Promise<T>; accept:(page:T)=>void
    loading:(value:boolean)=>void; failure:(reason:unknown)=>void
  }):Promise<void> {
    if (!options.cursor || (pending && pending.epoch === options.epoch)) return
    const operation = {epoch:options.epoch, cursor:options.cursor}
    pending = operation
    options.loading(true)
    const current = () => pending === operation && options.currentEpoch() === operation.epoch
    try {
      const page = await options.read(operation.cursor)
      if (current()) options.accept(page)
    } catch (reason) {
      if (current()) options.failure(reason)
    } finally {
      if (pending === operation) {
        pending = null
        options.loading(false)
      }
    }
  }
}
