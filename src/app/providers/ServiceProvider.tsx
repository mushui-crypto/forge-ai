import {createContext,useContext,useMemo,type ReactNode} from 'react'
import {appRuntime,type createRuntimeController} from '../bootstrap/runtime.ts'

type Access=ReturnType<typeof createRuntimeController>
const Context=createContext<Access|null>(null)
export function ServiceProvider({children,controller=appRuntime}:{children:ReactNode;controller?:Access}){
 const value=useMemo(()=>controller,[controller]);return <Context.Provider value={value}>{children}</Context.Provider>
}
export function useServiceAccess():Access {const value=useContext(Context);if(!value)throw new Error('ServiceProvider is missing');return value}
