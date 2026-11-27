import { lazy, memo, Suspense } from 'react'
import { remarkCjkBold } from './cjk-markdown'

const Markdown = lazy(async () => {
  const [{default: ReactMarkdown}, {default: remarkGfm}] = await Promise.all([
    import('react-markdown'), import('remark-gfm'),
  ])
  return {default: function DirectorMarkdown({text}:{text:string}){
    return <ReactMarkdown skipHtml disallowedElements={['img']} remarkPlugins={[remarkGfm, remarkCjkBold]}
      components={{table:({children})=><div className="director-table-scroll" role="region" aria-label="回复表格" tabIndex={0}><table>{children}</table></div>}}>
      {text}
    </ReactMarkdown>
  }}
})

export const DirectorReply = memo(function DirectorReply({text}:{text:string}){
  return <div className="director-message-text director-reply">
    <Suspense fallback={<p className="director-plain-text">{text}</p>}>
      <Markdown text={text}/>
    </Suspense>
  </div>
})
