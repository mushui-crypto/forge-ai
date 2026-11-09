import {createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {ServiceProvider,useServiceAccess} from '../src/app/providers/ServiceProvider.tsx'
import {createRuntimeController} from '../src/app/bootstrap/runtime.ts'
export async function probeProvider(){
 const controller=createRuntimeController(),element=document.createElement('div');document.body.appendChild(element);let injected=false
 function Probe(){injected=useServiceAccess()===controller;return null}
 const root=createRoot(element);root.render(createElement(ServiceProvider,{controller,children:createElement(Probe)}));await new Promise(resolve=>setTimeout(resolve,50));root.unmount();element.remove();return injected
}
