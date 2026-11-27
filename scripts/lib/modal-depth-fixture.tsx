import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {ModalDialog, ModalHeader, ModalBody, ModalFooter} from '../../src/components/ui/modal'
import {Select} from '../../src/components/ui/select'

function NestedForm({level}: {level: number}) {
  const [busy,setBusy] = useState(false)
  return <ModalDialog trigger={<button>Open level {level}</button>} busy={busy}>
    <ModalHeader title={`Level ${level}`}/>
    <ModalBody>
      <Select label="Fixture option" options={[{label:'Option',value:'option'}]}/>
      {level < 3 && <NestedForm level={level+1}/>}
    </ModalBody>
    <ModalFooter><button onClick={()=>setBusy(value=>!value)}>{busy?'Finish':'Start'}</button></ModalFooter>
  </ModalDialog>
}

export function mount(host: HTMLElement) {
  const root = createRoot(host)
  root.render(<NestedForm level={1}/>)
  return () => root.unmount()
}
