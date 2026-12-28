import React, {lazy, Suspense, useEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {ArrowRight, ArrowUpRight, Box, Compass, KeyRound, LayoutDashboard, LogOut, Menu, Monitor, Moon, Network, Server, Settings, SquareTerminal, Sun, X} from 'lucide-react'
import {api, useResource} from './api'
import {Badge, Button, CardTitle, ErrorNotice, Loading, Modal, PageTitle} from './ui'
import Overview from './Overview'
import DeviceSwitcher from './DeviceSwitcher'
import {DockerPage, NetworkPage, SSHPage} from './Management'
import './style.css'

const TerminalPage = lazy(() => import('./Terminal'))

const pages = {
  overview: [LayoutDashboard, '系统概览'],
  terminal: [SquareTerminal, 'Web 终端'],
  network: [Network, '组网与网络'],
  docker: [Box, '容器管理'],
  ssh: [KeyRound, 'SSH 主机'],
  settings: [Settings, '系统设置'],
}

const fonts = {
  system: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
  classic: 'Consolas, "Liberation Mono", monospace',
  courier: '"Courier New", monospace',
}
const terminalFamily = font => '"Console Powerline", ' + (fonts[font] || fonts.system)

function readPage() {
  const page = location.hash.slice(1)
  return Object.hasOwn(pages, page) ? page : 'overview'
}

function storeValue(key, value) {
  localStorage.setItem(key, JSON.stringify(value))
}
function readValue(key, fallback) {
  try {return JSON.parse(localStorage.getItem(key)) ?? fallback}
  catch {return fallback}
}

function Brand() {
  return <div className="brand">
    <span className="brand-icon"><SquareTerminal size={20} strokeWidth={2}/></span>
    <div className="brand-text">
      <strong>Server Console</strong>
      <small>Home-Mesh Control</small>
    </div>
  </div>
}

function SettingsPage({theme, setTheme, font, setFont, fontFamily, setFontFamily, tools}) {
  return <div className="page">
    <PageTitle title="系统设置"/>
    <section className="card settings-card">
      <CardTitle icon={Monitor} title="界面外观"/>
      <div className="settings-row">
        <div><strong>色彩主题</strong><p>自动跟随系统深浅色，或锁定固定显示模式。</p></div>
        <select aria-label="主题" value={theme} onChange={e => setTheme(e.target.value)}>
          <option value="system">跟随系统</option>
          <option value="light">亮色模式</option>
          <option value="dark">暗色模式</option>
        </select>
      </div>
    </section>
    <section className="card settings-card">
      <CardTitle icon={SquareTerminal} title="终端偏好"/>
      <div className="settings-row">
        <div><strong>等宽字体</strong><p>应用于持久 Zellij 终端（支持直接运行 codex 与 agy）。</p></div>
        <select aria-label="终端字体" value={fontFamily} onChange={e => setFontFamily(e.target.value)}>
          <option value="system">系统等宽 (SF Mono)</option>
          <option value="classic">Consolas</option>
          <option value="courier">Courier New</option>
        </select>
      </div>
      <div className="settings-row">
        <div><strong>终端字号</strong><p>适配桌面显示器或平板阅读距离。</p></div>
        <select aria-label="终端字号" value={font} onChange={e => setFont(Number(e.target.value))}>
          {[11,12,13,14,15,16,17,18,19,20,22,24].map(n => <option key={n} value={n}>{n} px</option>)}
        </select>
      </div>
      <div className="font-preview" style={{fontFamily: fonts[fontFamily], fontSize: font}}>
        <span>❯</span> zellij attach · codex · agy<br/>10.88.1.2 — Aa Bb Cc 01 23 45
      </div>
    </section>
    <section className="card settings-card">
      <CardTitle icon={Server} title="主机运行环境"/>
      {!tools && <Loading>正在检测主机工具…</Loading>}
      <p className="section-note">核心组件检测状态。日常开发与 AI CLI（Codex / Antigravity）可直接在「Web 终端」内调用。</p>
      {Object.entries(tools || {}).map(([name, installed]) => (
        <div className="settings-row" key={name}>
          <strong className="mono">{name}</strong>
          <Badge tone={installed ? 'good' : 'warning'}>{installed ? '已就绪' : '未安装'}</Badge>
        </div>
      ))}
    </section>
  </div>
}

function Dashboard({onLogout, authMode, theme, setTheme, dark}) {
  const [page, setPage] = useState(readPage)
  const [mobileNav, setMobileNav] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [tabs, setTabs] = useState(() => readValue('console-tabs', []))
  const [active, setActive] = useState(() => readValue('console-active', ''))
  const [font, setFont] = useState(() => readValue('console-font', 14))
  const [fontFamily, setFontFamily] = useState(() => readValue('console-font-family', 'system'))
  const overview = useResource('/overview', page === 'overview' ? 3000 : 10000)
  const tools = useResource('/tools', 30000)

  useEffect(() => {
    function route() {
      const next = readPage()
      setPage(next)
      if (next !== 'terminal') setHidden(false)
      setMobileNav(false)
    }
    window.addEventListener('hashchange', route)
    return () => window.removeEventListener('hashchange', route)
  }, [])
  useEffect(() => {storeValue('console-tabs', tabs); storeValue('console-active', active)}, [tabs, active])
  useEffect(() => {storeValue('console-font', font); storeValue('console-font-family', fontFamily)}, [font, fontFamily])

  function go(next) {
    if (next === page) setMobileNav(false)
    location.hash = next
  }
  function openTerminal(item) {
    setTabs(list => list.some(tab => tab.id === item.id) ? list : [...list, item])
    setActive(item.id)
    go('terminal')
  }
  async function logout() {
    setLogoutError('')
    try {await api('/logout', {method: 'POST'}); onLogout()}
    catch (e) {setLogoutError(e.message)}
  }
  function navLink(key) {
    const [Icon, text] = pages[key]
    return <a className={'nav-link' + (page === key ? ' active' : '')} key={key} href={'#' + key}
      aria-current={page === key ? 'page' : undefined} onClick={() => setMobileNav(false)}>
      <Icon size={17} strokeWidth={1.8}/><span>{text}</span>
    </a>
  }

  return <div className={'shell' + (hidden ? ' nav-hidden' : '') + (mobileNav ? ' nav-open' : '')}>
    {mobileNav && <button className="mobile-scrim" aria-label="关闭导航" onClick={() => setMobileNav(false)}/>}
    <aside className="sidebar" aria-label="侧栏">
      <div className="sidebar-brand">
        <Brand/>
        <Button icon={X} className="mobile-only" aria-label="关闭导航" onClick={() => setMobileNav(false)}/>
      </div>
      <nav className="navigation" aria-label="主导航">
        <div className="nav-label">主机控制</div>
        {['overview', 'terminal', 'network', 'docker', 'ssh'].map(navLink)}
        {(import.meta.env.VITE_HOME_URL || import.meta.env.VITE_MIHOMO_URL) && <>
          <div className="nav-rule"/>
          <div className="nav-label">独立站点</div>
          {import.meta.env.VITE_HOME_URL && <a className="nav-link external-link" href={import.meta.env.VITE_HOME_URL} target="_blank" rel="noreferrer">
            <Compass size={17} strokeWidth={1.8}/><span>主页</span><ArrowUpRight size={14}/>
          </a>}
          {import.meta.env.VITE_MIHOMO_URL && <a className="nav-link external-link" href={import.meta.env.VITE_MIHOMO_URL} target="_blank" rel="noreferrer">
            <Network size={17} strokeWidth={1.8}/><span>Mac Mihomo</span><ArrowUpRight size={14}/>
          </a>}
        </>}
      </nav>
      <div className="sidebar-bottom">
        {navLink('settings')}
        <div className="profile">
          <span className="avatar">A</span>
          <div><strong>Aaron</strong><small className="mono">{overview.data?.mesh_ip || overview.data?.ip || '—'}</small></div>
          <Button icon={LogOut} aria-label="退出登录" title="退出登录" onClick={() => {setLogoutError(''); setLoggingOut(true)}}/>
        </div>
      </div>
    </aside>
    <main className={page === 'terminal' ? 'main workspace-main' : 'main'}>
      {!hidden && <header className="topbar">
        <div className="topbar-left">
          <Button icon={Menu} className="mobile-only" aria-label="打开导航" onClick={() => setMobileNav(true)}/>
          <div className="breadcrumb">
            <DeviceSwitcher hostname={overview.data?.hostname || 'mac-mini'}/>
            <span className="slash">/</span>
            <strong>{pages[page][1]}</strong>
          </div>
        </div>
        <div className="topbar-right">
          {overview.data?.mesh_ip && <span className="topbar-ip mono">{overview.data.mesh_ip}</span>}
          <span className="topbar-platform">{overview.data?.os || ''}</span>
          <Badge tone={overview.error ? 'bad' : overview.data ? 'good' : 'neutral'}>
            {overview.error ? '连接中断' : overview.data ? '在线' : '连接中'}
          </Badge>
          <div className="topbar-divider"/>
          <Button icon={dark ? Sun : Moon} aria-label={dark ? '切换为亮色' : '切换为暗色'} title="切换主题" onClick={() => setTheme(dark ? 'light' : 'dark')}/>
        </div>
      </header>}
      {page === 'overview' && <Overview data={overview.data} error={overview.error} go={go}/>}
      {page === 'terminal' && <Suspense fallback={<Loading/>}><TerminalPage kind="shell" font={font} family={terminalFamily(fontFamily)}
        hidden={hidden} setHidden={setHidden} tabs={tabs} setTabs={setTabs} active={active} select={setActive} tools={tools.data}/></Suspense>}
      {page === 'docker' && <DockerPage openTerminal={openTerminal}/>}
      {page === 'ssh' && <SSHPage openTerminal={openTerminal}/>}
      {page === 'network' && <NetworkPage/>}
      {page === 'settings' && <SettingsPage {...{theme, setTheme, font, setFont, fontFamily, setFontFamily, tools: tools.data}}/>}
    </main>
    {loggingOut && <Modal title={authMode === 'gateway' ? '内网可信网关登录' : '退出登录'} onClose={() => setLoggingOut(false)}>
      {authMode === 'gateway'
        ? <p>当前经 Aether 可信内网免登录访问，无需单独退出。如需管理公网会话或撤销设备信任，请前往 Aether Home「设置」。</p>
        : <p>持久 Zellij 终端会话将继续在后台运行。</p>}
      <ErrorNotice>{logoutError}</ErrorNotice>
      <div className="form-actions">
        <Button onClick={() => setLoggingOut(false)}>{authMode === 'gateway' ? '知道了' : '取消'}</Button>
        {authMode !== 'gateway' && <Button variant="primary" onClick={logout}>退出登录</Button>}
      </div>
    </Modal>}
  </div>
}

function Login({configured, done}) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {await api('/login', {method: 'POST', body: {password}}); done()}
    catch (e) {setError(e.message)}
    finally {setBusy(false)}
  }
  return <main className="login-screen">
    <div className="login-box">
      <Brand/>
      <section className="card login-card">
        <h1>登录主机控制台</h1>
        <p className="login-sub">连接北京 Mac mini 算力与网络管理中枢</p>
        {!configured ? <div className="notice warning">请先在主机上执行 <code>./console password</code>，设置后刷新页面。</div> :
          <form className="form" onSubmit={submit}>
            <label>管理密码<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required autoFocus maxLength={256}/></label>
            <ErrorNotice>{error}</ErrorNotice>
            <button className="button primary" disabled={busy}>{busy ? '正在验证…' : '进入控制台'}<ArrowRight size={16}/></button>
          </form>}
      </section>
    </div>
  </main>
}

function App() {
  const resource = useResource('/auth')
  const [user, setUser] = useState(null)
  const [theme, setTheme] = useState(() => readValue('console-theme', 'system'))
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const dark = theme === 'dark' || (theme === 'system' && systemDark)
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const update = event => setSystemDark(event.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    storeValue('console-theme', theme)
  }, [dark, theme])
  useEffect(() => {
    const logout = () => setUser(false)
    window.addEventListener('console-logout', logout)
    return () => window.removeEventListener('console-logout', logout)
  }, [])
  if (!resource.data) return <main className="login-screen"><div className="login-box"><Brand/>{resource.error ? <><ErrorNotice>{resource.error}</ErrorNotice><Button onClick={resource.reload}>重试</Button></> : <p role="status">正在连接主机…</p>}</div></main>
  if (user ?? resource.data.authenticated) return <Dashboard onLogout={() => setUser(false)} authMode={resource.data.mode || 'session'} {...{theme, setTheme, dark}}/>
  return <Login configured={resource.data.configured} done={() => setUser(true)}/>
}

createRoot(document.getElementById('root')).render(<App/>)
