export interface GuestProfile {
  id: string
  name: string
  createdAt: number
  lastUsedAt: number
}

const PROFILES_KEY = 'qreader-guest-profiles'
const ACTIVE_KEY = 'qreader-active-guest'
let activeId: string | null | undefined

function setActiveGuestId(id: string): void {
  activeId = id
  try { sessionStorage.setItem(ACTIVE_KEY, id) } catch {}
  // New tabs can start with the last selected guest; open tabs keep their own.
  try { localStorage.setItem(ACTIVE_KEY, id) } catch {}
}

function readProfiles(): GuestProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter(p => p && typeof p.id === 'string' && typeof p.name === 'string') : []
  } catch { return [] }
}

function writeProfiles(profiles: GuestProfile[]): void {
  try { localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles)) } catch {}
}

export function getGuestProfiles(): GuestProfile[] { return readProfiles().sort((a, b) => a.createdAt - b.createdAt) }

export function getActiveGuest(): GuestProfile | null {
  if (activeId === undefined) {
    activeId = null
    try { activeId = sessionStorage.getItem(ACTIVE_KEY) } catch {}
    if (!activeId) {
      try { activeId = localStorage.getItem(ACTIVE_KEY) } catch {}
    }
    if (activeId) {
      try { sessionStorage.setItem(ACTIVE_KEY, activeId) } catch {}
    }
  }
  return activeId ? readProfiles().find(profile => profile.id === activeId) ?? null : null
}

export function createGuest(name: string): GuestProfile {
  const profiles = readProfiles()
  const now = Date.now()
  const id = profiles.length === 0 ? 'default' : `guest-${globalThis.crypto?.randomUUID?.() || `${now}-${Math.random().toString(36).slice(2, 10)}`}`
  const profile: GuestProfile = { id, name: name.trim() || `游客 ${profiles.length + 1}`, createdAt: now, lastUsedAt: now }
  writeProfiles([...profiles, profile])
  setActiveGuestId(id)
  return profile
}

export function activateGuest(id: string): GuestProfile | null {
  const profiles = readProfiles()
  const profile = profiles.find(item => item.id === id)
  if (!profile) return null
  const updated = profiles.map(item => item.id === id ? { ...item, lastUsedAt: Date.now() } : item)
  writeProfiles(updated)
  setActiveGuestId(id)
  return updated.find(item => item.id === id) ?? profile
}

export function profileStorageKey(key: string): string {
  const profile = getActiveGuest()
  return profile && profile.id !== 'default' ? `${profile.id}:${key}` : key
}
