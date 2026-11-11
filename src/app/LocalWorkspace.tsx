import App from '../App'
import { ServiceProvider } from './providers/ServiceProvider'
import { ProjectProvider } from './providers/ProjectProvider'
import { ProjectGate } from './providers/ProjectGate'
import { RecoveryProvider } from './providers/RecoveryProvider'

export default function LocalWorkspace(){return <ServiceProvider><ProjectProvider><RecoveryProvider><ProjectGate><App/></ProjectGate></RecoveryProvider></ProjectProvider></ServiceProvider>}
