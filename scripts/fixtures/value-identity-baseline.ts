// Frozen from fc7bc02, names only changed for the journal export; never used by production.
export const isObject=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)
export const stable=(x:unknown):string=>{if(Array.isArray(x))return `[${x.map(stable).join(',')}]`;if(x&&typeof x==='object')return `{${Object.keys(x).sort().map(k=>`${JSON.stringify(k)}:${stable((x as Record<string,unknown>)[k])}`).join(',')}}`;return JSON.stringify(x)}
export const same=(a:unknown,b:unknown):boolean=>stable(a)===stable(b)
export const journalCanonical=(x:unknown):string=>{if(Array.isArray(x))return `[${x.map(journalCanonical).join(',')}]`;if(x&&typeof x==='object')return `{${Object.keys(x).sort().map(k=>`${JSON.stringify(k)}:${journalCanonical((x as Record<string,unknown>)[k])}`).join(',')}}`;return JSON.stringify(x)}
