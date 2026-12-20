import type { Project } from '../types'

const DB_NAME = 'magazine-maker'
const STORE = 'projects'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode)
        const req = run(t.objectStore(STORE))
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
        t.oncomplete = () => db.close()
      }),
  )
}

export function listProjects(): Promise<Project[]> {
  return tx<Project[]>('readonly', (s) => s.getAll() as IDBRequest<Project[]>).then((all) =>
    all.sort((a, b) => b.updatedAt - a.updatedAt),
  )
}

export function saveProject(p: Project): Promise<void> {
  return tx('readwrite', (s) => s.put(p)).then(() => undefined)
}

export function deleteProject(id: string): Promise<void> {
  return tx('readwrite', (s) => s.delete(id)).then(() => undefined)
}
