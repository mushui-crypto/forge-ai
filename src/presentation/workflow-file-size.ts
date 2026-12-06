export function formatWorkflowFileSize(bytes: number): string {
  const kibibyte = 1024
  const mebibyte = kibibyte * kibibyte
  if (bytes < kibibyte) return `${bytes} B`
  if (bytes < mebibyte) return `${(bytes / kibibyte).toFixed(1)} KB`
  return `${(bytes / mebibyte).toFixed(1)} MB`
}
