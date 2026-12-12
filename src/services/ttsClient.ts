const TTS_ORIGIN = 'http://localhost:3004'
let session: Promise<string> | null = null

function sessionToken() {
  if (!session) {
    session = fetch(`${TTS_ORIGIN}/api/session`, { signal: AbortSignal.timeout(3000), cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('本地语音服务暂未连接')
        const { token } = await response.json()
        if (typeof token !== 'string' || !token) throw new Error('本地语音会话无效')
        return token
      }).catch(error => { session = null; throw error })
  }
  return session
}

/** Reacquire the token once if the local server was restarted. */
export async function ttsFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (new URL(url).origin !== TTS_ORIGIN) throw new Error('无效的语音服务地址')
  if ((init.method || 'GET').toUpperCase() !== 'POST') return fetch(url, init)
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await sessionToken()
    init.signal?.throwIfAborted()
    const headers = new Headers(init.headers)
    headers.set('X-QReader-Token', token)
    const response = await fetch(url, { ...init, headers })
    if (response.status !== 401 || attempt === 1) return response
    await response.body?.cancel()
    session = null
  }
  throw new Error('本地语音会话无效')
}
