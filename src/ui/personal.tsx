import { useState, useSyncExternalStore } from 'react'
import { Bird, Camera, Cat, Fish, Ghost, Orbit, Pencil, Rabbit } from 'lucide-react'
import { account, firstProfile, type AccountSync } from '../data/account.ts'
import { avatars, emptyPersonal, validPersonal, type Personal } from '../data/personal.ts'
import { notify } from '../data/store.ts'
import { Modal } from './shared.tsx'

const designs = {
  cat: [Cat, '小猫', '#ffbd84'],
  rabbit: [Rabbit, '兔子', '#ffafbd'],
  bird: [Bird, '小鸟', '#a3d9fb'],
  ghost: [Ghost, '幽灵', '#c2b2f5'],
  orbit: [Orbit, '行星', '#ffda64'],
  fish: [Fish, '小鱼', '#8edcbd'],
} as const

function Avatar({ value }: { value: string }) {
  const preset = avatars.find(id => id === value)
  if (!preset) return <img className="profile-avatar" src={value} alt="" />
  const [Icon, , background] = designs[preset]
  return (
    <span aria-hidden="true" className="profile-avatar" style={{ background }}>
      <Icon strokeWidth={2.2} />
    </span>
  )
}

const initial = () => firstProfile?.personal ?? emptyPersonal
const idle = () => () => {}
function usePersonal() {
  return useSyncExternalStore(account?.subscribe ?? idle, account?.personal ?? initial)
}

export function ProfileLink({ active }: { active: boolean }) {
  const profile = usePersonal()
  return (
    <a href="#/my" className="profile-link" aria-label="个人主页" aria-current={active ? 'page' : undefined}
      title={(profile.nickname || firstProfile?.username || '番映用户') + ' · 个人主页'}>
      <Avatar value={profile.avatar} />
    </a>
  )
}

async function resizeAvatar(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024)
    throw Error('请选择不超过 10 MB 的 JPG、PNG 或 WebP 图片。')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 192
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fffefa'
    ctx.fillRect(0, 0, 192, 192)
    const w = image.naturalWidth, h = image.naturalHeight, size = Math.min(w, h)
    ctx.drawImage(image, (w - size) / 2, (h - size) / 2, size, size, 0, 0, 192, 192)
    return canvas.toDataURL('image/jpeg', 0.85)
  } finally {
    URL.revokeObjectURL(url)
  }
}

function Editor({ sync, original, close }: { sync: AccountSync; original: Personal; close: () => void }) {
  const [draft, set] = useState(original)
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  async function choose(file: File) {
    wait(true)
    report('')
    try {
      const avatar = await resizeAvatar(file)
      if (!validPersonal({ ...emptyPersonal, avatar })) throw Error('头像过大，请换一张图片。')
      set({ ...draft, avatar })
    } catch (e) {
      report(e instanceof DOMException ? '无法读取图片，请换一张试试。' : (e as Error).message)
    } finally {
      wait(false)
    }
  }
  async function save() {
    const personal = { ...draft, nickname: draft.nickname.trim(), bio: draft.bio.trim() }
    if (!validPersonal(personal)) return report('请检查昵称和个性签名。')
    wait(true)
    const ok = await sync.run({ original, personal })
    wait(false)
    if (!ok) {
      report(sync.snapshot().label.includes('冲突') ? '其他设备已更新资料，请关闭后重新编辑。' : '未能确认保存，请检查网络后重试。')
      return
    }
    close()
    notify('个人资料已保存')
  }
  return (
    <Modal title="编辑个人资料" close={() => { if (!busy) close() }}>
      <form className="profile-editor" onSubmit={e => { e.preventDefault(); void save() }}>
        <fieldset disabled={busy}>
          <div className="profile-upload">
            <Avatar value={draft.avatar} />
            <div>
              <label className="link">
                <Camera size={18} />上传头像
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => {
                  const file = e.currentTarget.files?.[0]
                  e.currentTarget.value = ''
                  if (file) void choose(file)
                }} />
              </label>
              <p className="hint">居中裁成方形，保存时仅上传缩略图。</p>
            </div>
          </div>
          <div role="group" aria-label="预设头像" className="profile-presets">
            {avatars.map(id => (
              <button type="button" key={id} aria-label={designs[id][1]} aria-pressed={id === draft.avatar}
                onClick={() => set({ ...draft, avatar: id })}>
                <Avatar value={id} />
              </button>
            ))}
          </div>
          <label>昵称
            <input type="text" autoComplete="off" placeholder={firstProfile?.username || '番映用户'} maxLength={24} value={draft.nickname}
              onChange={e => set({ ...draft, nickname: e.target.value })} />
          </label>
          <label>个性签名
            <input type="text" autoComplete="off" maxLength={120} placeholder="写一句喜欢的台词" value={draft.bio}
              onChange={e => set({ ...draft, bio: e.target.value })} />
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="row">
            <button type="button" className="btn secondary" onClick={close}>取消</button>
            <button type="submit" className="btn primary">{busy ? '处理中…' : '保存资料'}</button>
          </div>
        </fieldset>
      </form>
    </Modal>
  )
}

export function PersonalCard() {
  const profile = usePersonal()
  const [draft, edit] = useState<Personal>()
  return (
    <section className="personal-card" aria-label="个人资料">
      <Avatar value={profile.avatar} />
      <div>
        <h2>{profile.nickname || firstProfile?.username || '番映用户'}</h2>
        <p>{profile.bio || '还没有填写个性签名'}</p>
      </div>
      {account && <button className="btn secondary" onClick={() => edit(profile)}>
        <Pencil size={16} />编辑资料
      </button>}
      {draft && account && <Editor original={draft} close={() => edit(undefined)} sync={account} />}
    </section>
  )
}
