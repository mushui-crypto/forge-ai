import {createRoot} from 'react-dom/client'
import {ServiceProvider} from '../../src/app/providers/ServiceProvider'
import {ProjectProvider} from '../../src/app/providers/ProjectProvider'
import {RecoveryProvider} from '../../src/app/providers/RecoveryProvider'
import {useCanvasController} from '../../src/app/providers/useCanvasController'
import {CanvasWorkspaceView} from '../../src/components/canvas/CanvasWorkspace'

function LocalCanvas({id}:{id:string}){
  const canvas=useCanvasController(id)
  return <CanvasWorkspaceView project={{id,name:'History fixture',genre:'',style:''}} canvas={canvas} onNavigate={()=>{}}/>
}

// The retired workspace is mounted only in the browser test's disposable profile.
export function mountLocalCanvas(id:string){
  document.getElementById('root')!.hidden=true
  const host=document.createElement('div')
  document.body.append(host)
  createRoot(host).render(<ServiceProvider><ProjectProvider><RecoveryProvider>
    <LocalCanvas id={id}/>
  </RecoveryProvider></ProjectProvider></ServiceProvider>)
}
