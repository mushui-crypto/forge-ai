const messages = new Map([
  ['MEDIA_WORKER_BUSY', '当前处理任务较多，请稍后重试。'],
  ['MEDIA_WORKER_UNAVAILABLE', '图片处理服务暂时不可用，请稍后重试。'],
  ['MEDIA_WORKER_QUARANTINED', '图片处理服务暂时不可用，请稍后重试。'],
  ['MEDIA_WORKER_TIMEOUT', '处理超时，请检查任务结果后再重试。'],
  ['MEDIA_WORKER_REJECTED', '图片无法通过校验。'],
])

export const imagePromotionFailure = (code: string) => messages.get(code)
export const imagePromotionRunning = '任务正在处理中，暂不支持取消。'
