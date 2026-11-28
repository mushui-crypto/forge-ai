import type {createCharacterReferenceSpecification, NormalizedBounds} from './multiview.ts'

export type Candidate = {image:Buffer;attempt:number;prompt:string;reference_direction:string|null;source_height_fraction:number;normalization_scale:number;bounds:NormalizedBounds}
export type Reference = {spec:ReturnType<typeof createCharacterReferenceSpecification>;observations:Record<string,unknown>;assumptions:string[]}
type Checkpoint = {reference:Reference;candidates:Map<number,Candidate>;size:number;expires:number}

export class MultiviewCheckpoints {
  private entries = new Map<string,Checkpoint>()

  get(key:string) {
    const now = Date.now()
    for (const [id,item] of this.entries) if (item.expires <= now) this.entries.delete(id)
    return this.entries.get(key)
  }

  save(key:string, reference:Reference, candidates:Map<number,Candidate>) {
    let size = Buffer.byteLength(JSON.stringify(reference))
    for (const {image,...metadata} of candidates.values()) size += image.length + Buffer.byteLength(JSON.stringify(metadata))
    this.entries.delete(key)
    const capacity = 48 * 1024 * 1024
    if (size > capacity) return
    let total = size
    for (const item of this.entries.values()) total += item.size
    for (const [id,item] of this.entries) {
      if (total <= capacity && this.entries.size < 8) break
      this.entries.delete(id)
      total -= item.size
    }
    this.entries.set(key,{reference,candidates:new Map(candidates),size,expires:Date.now()+30*60_000})
  }

  delete(key:string) { this.entries.delete(key) }
}
