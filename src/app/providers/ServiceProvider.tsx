import {createContext,useContext,useMemo,type ReactNode} from 'react'
import {appRuntime,type createLocalRuntimeController} from '../bootstrap/runtime.ts'

/**
 * Compatibility provider for the retired IndexedDB workspace. Server Mode
 * composes its API boundary directly and does not mount this provider.
 *
 * @deprecated Keep only for regression fixtures and legacy data readers.
 */
type Access=ReturnType<typeof createLocalRuntimeController>
const Context=createContext<Access|null>(null)
export function ServiceProvider({children,controller=appRuntime}:{children:ReactNode;controller?:Access}){
 const value=useMemo(()=>controller,[controller]);return <Context.Provider value={value}>{children}</Context.Provider>
}
export function useServiceAccess():Access {const value=useContext(Context);if(!value)throw new Error('ServiceProvider is missing');return value}
