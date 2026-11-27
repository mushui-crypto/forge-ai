import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {ModalDialog, ModalHeader, ModalBody, ModalFooter} from '../../src/components/ui/modal'
import {DangerConfirmation} from '../../src/components/ui/danger-confirmation'
import {OutputPreview} from '../../src/server-mode/WorkflowOutputCards'
import {Select} from '../../src/components/ui/select'

function NestedForm({level}: {level: number}) {
  const [busy,setBusy] = useState(false)
  const [closes,setCloses] = useState(0)
  return <>
    <output aria-label={`Level ${level} close count`}>{closes}</output>
    <ModalDialog onOpenChange={open=>{if(!open)setCloses(count=>count+1)}} trigger={<button>Open level {level}</button>} busy={busy}>
      <ModalHeader title={`Level ${level}`}/>
      <ModalBody>
        <input aria-label="Draft"/>
        <Select label="Fixture option" options={[{label:'Option',value:'option'}]}/>
        {level < 3 && <NestedForm level={level+1}/>}
      </ModalBody>
      <ModalFooter><button onClick={()=>setBusy(value=>!value)}>{busy?'Finish':'Start'}</button></ModalFooter>
    </ModalDialog>
  </>
}

function ReviewFixtures() {
  const [opener,setOpener] = useState<HTMLElement|null>(null)
  const [confirmed,setConfirmed] = useState(false)
  const [version,setVersion] = useState(1)
  return <>
    <NestedForm level={1}/>
    <button onClick={event=>setOpener(event.currentTarget)}>Review cleanup</button>
    {opener && <DangerConfirmation onClose={()=>setOpener(null)} action={{opener,title:'Cleanup scope',confirmLabel:'Confirm cleanup',
      description:Array.from({length:90},(_,i)=>`cleanup-key-${i+1}`).join('\n'),run:async()=>setConfirmed(true)}}/>}
    {confirmed && <output>Cleanup confirmed</output>}
    <button onClick={()=>setVersion(value=>value+1)}>Update output</button>
    <ul><OutputPreview path="/api/v1/fixture" index={0} item={{executionId:null,outputId:'fixture',dataType:'text@1'}}
      label="Fixture output" thumbnail="Read output" text={`# Heading ${version}A\n\n## Heading ${version}B`}/></ul>
  </>
}

export function mount(host: HTMLElement) {
  const root = createRoot(host)
  root.render(<ReviewFixtures/>)
  return () => root.unmount()
}
