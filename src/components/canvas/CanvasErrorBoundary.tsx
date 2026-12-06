import {Component, type ErrorInfo, type ReactNode} from 'react'
import {Button} from '@/components/ui/button'

/** What the remounted canvas shows once, so the user knows why play stopped. */
export const CANVAS_PLAY_RECOVERED_NOTICE = '试玩出错，已退回画布'
export const CANVAS_RECOVERED_NOTICE = '画布出错，已重新载入画布'
/** A second crash this soon after recovering means remounting does not help; stop and let the user retry. */
const REPEAT_WINDOW_MS = 10_000

type Slot = {onPlayModeChange: (playing: boolean) => void; notice?: string}
type Props = {children: (slot: Slot) => ReactNode}
type State = {epoch: number; notice?: string; failedAt: number | null; stuck: boolean; crashed: boolean}

/**
 * Keeps a canvas render error inside the canvas: the canvas remounts (which leaves play mode) and shows a notice,
 * instead of the whole workspace falling back to the top-level error screen.
 */
export class CanvasErrorBoundary extends Component<Props, State> {
  state: State = {epoch: 0, failedAt: null, stuck: false, crashed: false}
  private playing = false
  private readonly onPlayModeChange = (playing: boolean) => { this.playing = playing }

  /** Renders nothing for the one commit between the error and the remount below. */
  static getDerivedStateFromError(): Partial<State> { return {crashed: true} }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const playing = this.playing
    console.error('[canvas] render error', {playing, error, componentStack: info.componentStack})
    this.playing = false
    const now = Date.now()
    const stuck = this.state.failedAt !== null && now - this.state.failedAt < REPEAT_WINDOW_MS
    this.setState(current => ({
      epoch: current.epoch + 1,
      failedAt: now,
      stuck,
      crashed: false,
      notice: playing ? CANVAS_PLAY_RECOVERED_NOTICE : CANVAS_RECOVERED_NOTICE,
    }))
  }

  private readonly retry = () => this.setState(current => ({epoch: current.epoch + 1, failedAt: null, stuck: false, notice: undefined}))

  render() {
    if (this.state.crashed) return null
    if (this.state.stuck) return <section className="canvas-error-fallback" role="alert">
      <strong>画布暂时无法显示</strong>
      <Button type="button" variant="brand" size="sm" onClick={this.retry}>重新载入画布</Button>
    </section>
    return <CanvasEpoch key={this.state.epoch}>{this.props.children({onPlayModeChange: this.onPlayModeChange, notice: this.state.notice})}</CanvasEpoch>
  }
}

function CanvasEpoch({children}: {children: ReactNode}) { return children }
