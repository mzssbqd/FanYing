// Loaded only by the private server build. The shared Sites and LAN clients have no account UI.
const logout = document.createElement('button')
logout.textContent = '退出登录'
logout.className = 'btn'
logout.type = 'button'
const account = document.createElement('div')
account.id = 'server-account'
account.append(logout)
document.body.append(account)

const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('kazumi-session') : null
function leave() {
  document.documentElement.hidden = true
  location.replace('/login')
}
if (channel) channel.onmessage = leave

logout.onclick = async () => {
  logout.disabled = true
  try {
    const res = await fetch('/logout', {
      method: 'POST',
      redirect: 'manual',
      referrerPolicy: 'same-origin',
    })
    if (res.type !== 'opaqueredirect') throw Error('退出失败')
    channel?.postMessage('logout')
    leave()
  } catch {
    logout.disabled = false
    logout.textContent = '退出失败，重试'
  }
}

// A restored tab must revalidate before showing private content.
async function check() {
  if (document.visibilityState === 'hidden') {
    document.documentElement.style.visibility = 'hidden'
    return
  }
  try {
    const response = await fetch('/api/profile', {
      method: 'POST', cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'X-Kazumi': 'web' },
      body: JSON.stringify({ op: 'identity' }),
    })
    if (response.status === 401) return leave()
    if (!response.ok) return location.reload()
    const previous = document.documentElement.dataset.profile
    if (previous && (await response.json()).scope !== previous) {
      document.documentElement.hidden = true
      return location.reload()
    }
    if (document.visibilityState === 'visible') {
      document.documentElement.hidden = false
      document.documentElement.style.visibility = ''
    }
  } catch {
    if (document.documentElement.hidden || document.documentElement.style.visibility) location.reload()
  }
}
addEventListener('pagehide', () => {
  document.documentElement.hidden = true
})
addEventListener('pageshow', (e) => {
  if (e.persisted) check()
})
document.addEventListener('visibilitychange', check)
setInterval(check, 60000)
