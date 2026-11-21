import { LoaderCircle } from 'lucide-react'
import './generation-spinner.css'

export function GenerationSpinner({ size = 16 }: { size?: number }) {
  return <LoaderCircle className="generation-spinner" size={size} aria-hidden="true"/>
}
