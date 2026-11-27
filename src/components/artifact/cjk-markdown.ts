type Code = number | null

interface MicromarkToken {
  type: string
  _open?: boolean
  _close?: boolean
}

interface MicromarkConstruct {
  name?: string
  add?: 'before' | 'after'
  resolveAll?: (events: unknown[], context: MicromarkContext) => unknown[]
  tokenize?: (this: MicromarkTokenizeContext, effects: MicromarkEffects, ok: MicromarkState) => MicromarkState
}

interface MicromarkContext {
  parser: {
    constructs: {
      insideSpan: { null: MicromarkConstruct[] }
    }
  }
}

interface MicromarkTokenizeContext {
  previous: Code
  parser: {
    constructs: {
      attentionMarkers: { null: number[] }
    }
  }
}

interface MicromarkEffects {
  enter(type: string): MicromarkToken
  exit(type: string): MicromarkToken
  consume(code: Code): void
}

type MicromarkState = (code: Code) => MicromarkState | void

interface ProcessorLike {
  data(): {
    micromarkExtensions?: Array<{
      text?: Record<number, MicromarkConstruct>
    }>
  }
}

const cjkCharRe = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u
const cjkPunctRe = /[\u3000-\u303F\uFE30-\uFE4F\uFF01-\uFF60\uFFE0-\uFFE6\u2014\u2018\u2019\u201C\u201D\u2026]/
const unicodePunctRe = /\p{P}|\p{S}/u
const unicodeSpaceRe = /\s/

function codeChar(code: Code): string | null {
  return code !== null && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : null
}

function classify(code: Code): 1 | 2 | undefined {
  if (code === null || code < 0 || code === 32) return 1
  const char = codeChar(code)
  if (!char) return undefined
  if (unicodeSpaceRe.test(char)) return 1
  if (unicodePunctRe.test(char)) return 2
  return undefined
}

function isCjkChar(code: Code): boolean {
  const char = codeChar(code)
  return char !== null && cjkCharRe.test(char)
}

function isCjkPunct(code: Code): boolean {
  const char = codeChar(code)
  return char !== null && cjkPunctRe.test(char)
}

/**
 * Remark plugin that enables CommonMark `**...**` strong emphasis when
 * adjacent to CJK characters and CJK punctuation without altering code spans,
 * escaped asterisks, or pure ASCII flanking rules.
 */
export function remarkCjkBold(this: unknown): undefined {
  const data = (this as ProcessorLike).data()
  const micromarkExtensions = data.micromarkExtensions ?? (data.micromarkExtensions = [])
  const cjkAttention: MicromarkConstruct = {
    name: 'cjkAttention',
    add: 'before',
    resolveAll(events, context) {
      const coreAttention = context.parser.constructs.insideSpan.null.find(item => item.name === 'attention')
      return coreAttention?.resolveAll ? coreAttention.resolveAll(events, context) : events
    },
    tokenize(effects, ok) {
      const attentionMarkers = this.parser.constructs.attentionMarkers.null
      const previous = this.previous
      const before = classify(previous)
      let count = 0

      function start(code: Code): MicromarkState | void {
        effects.enter('attentionSequence')
        return inside(code)
      }

      function inside(code: Code): MicromarkState | void {
        if (code === 42) {
          count++
          effects.consume(code)
          return inside
        }
        const token = effects.exit('attentionSequence')
        const after = classify(code)
        const stdOpen =
          !after ||
          (after === 2 && Boolean(before)) ||
          (code !== null && attentionMarkers.includes(code) && code !== 42 && code !== 95)
        const stdClose =
          !before ||
          (before === 2 && Boolean(after)) ||
          (previous !== null && attentionMarkers.includes(previous) && previous !== 42 && previous !== 95)
        // CommonMark rejects punctuation-adjacent `**` when the outside side is
        // an unspaced CJK character; relax only for `**`+ spans touching CJK.
        const cjkOpen = count >= 2 && after === 2 && (isCjkChar(previous) || isCjkPunct(code))
        const cjkClose = count >= 2 && before === 2 && (isCjkPunct(previous) || isCjkChar(code))
        token._open = Boolean(stdOpen || cjkOpen)
        token._close = Boolean(stdClose || cjkClose)
        return ok(code)
      }

      return start
    },
  }
  micromarkExtensions.push({
    text: {
      42: cjkAttention,
    },
  })
}
