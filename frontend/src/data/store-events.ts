// 本地存储变更通知：
// - 同一标签页内的写入通过 CustomEvent 即时通知；
// - 其他标签页的写入由浏览器 storage 事件通知。
// 各数据 store 统一走这里，工作台据此刷新恢复状态。

export const STORE_CHANGE_EVENT = 'field-notebook:change'

export type StoreChangeHandler = (key: string) => void

export function notifyStoreChange(key: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(STORE_CHANGE_EVENT, { detail: { key } }))
}

export function onStoreChange(handler: StoreChangeHandler): () => void {
  if (typeof window === 'undefined') return () => {}
  const storageHandler = (event: StorageEvent) => {
    if (event.key) handler(event.key)
  }
  const customHandler = (event: Event) => {
    const key = (event as CustomEvent<{ key?: string }>).detail?.key ?? ''
    if (key) handler(key)
  }
  window.addEventListener('storage', storageHandler)
  window.addEventListener(STORE_CHANGE_EVENT, customHandler)
  return () => {
    window.removeEventListener('storage', storageHandler)
    window.removeEventListener(STORE_CHANGE_EVENT, customHandler)
  }
}
