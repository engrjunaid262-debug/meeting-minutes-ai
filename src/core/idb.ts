/** Small promise wrapper over IndexedDB. */
export const req = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
export function openDb(name: string, version: number, up: (db: IDBDatabase, old: number) => void): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open(name, version)
    r.onupgradeneeded = e => up(r.result, e.oldVersion)
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result) }
    r.onerror = () => no(r.error)
    r.onblocked = () => no(new Error('The database is open in another window. Close it and try again.'))
  })
}
export function tx<T>(db: IDBDatabase, stores: string | string[], mode: IDBTransactionMode, f: (t: IDBTransaction) => Promise<T> | T): Promise<T> {
  return new Promise((ok, no) => {
    // strict durability: recording must survive a power cut
    const t = db.transaction(stores, mode, mode === 'readwrite' ? { durability: 'strict' } as any : undefined)
    let v: T
    t.oncomplete = () => ok(v)
    t.onerror = () => no(t.error); t.onabort = () => no(t.error ?? new Error('Storage operation was cancelled'))
    Promise.resolve(f(t)).then(x => { v = x }, e => { try { t.abort() } catch { /* finished */ } no(e) })
  })
}
export const dropDb = (name: string) => new Promise<void>((ok, no) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = () => ok(); r.onerror = () => no(r.error); r.onblocked = () => {} })
