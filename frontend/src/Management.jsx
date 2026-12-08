import React, {useState} from 'react'
import {Activity, ArrowUpRight, Box, Cable, ChevronDown, ChevronRight, FileText, KeyRound, Layers, Network, Pencil, Play, Plus, Radio, RefreshCw, Shield, Square, SquareTerminal, Trash2} from 'lucide-react'
import {api, bytes, useResource} from './api'
import {Badge, Button, CardTitle, Empty, ErrorNotice, Loading, Modal, PageTitle} from './ui'

export function DockerPage({openTerminal}) {
  const resource = useResource('/docker', 12000)
  const ready = resource.data?.state === 'ready'
  const usage = useResource(ready && resource.data.containers.some(item => item.State === 'running') ? '/docker/stats' : null, 12000)
  const [dialog, setDialog] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [log, setLog] = useState('')
  const state = resource.data?.state
  const stateText = {missing: 'Docker 未安装', denied: '当前用户无权访问 Docker', offline: 'Docker Engine 未连接'}
  const actions = {start: '启动', stop: '停止', restart: '重启'}
  async function operate(item, action) {
    setBusy(true)
    setError('')
    try {
      const result = await api('/docker/' + item.ID + '/' + action, {method: action === 'logs' ? 'GET' : 'POST'})
      if (action === 'terminal') openTerminal(result)
      else if (action === 'logs') setLog(result.output || '最近没有日志')
      else {setDialog(null); resource.reload(); usage.reload()}
    } catch (e) {setError(e.message)}
    finally {setBusy(false)}
  }
  return <div className="page">
    <PageTitle title="容器管理">
      {ready && <Badge tone="good">Engine {resource.data.version}</Badge>}
      <Button icon={RefreshCw} onClick={() => {resource.reload(); usage.reload()}}>刷新</Button>
    </PageTitle>
    <ErrorNotice>{resource.error || (!dialog && error)}</ErrorNotice>
    {!state && !resource.error && <Loading/>}
    {state && !ready && <section className="card"><Empty icon={Box} title={stateText[state]}>
      <p>{state === 'missing' ? 'macOS 可安装 OrbStack 或 Docker Desktop。' : state === 'denied' ? '请检查当前用户的 Docker socket 权限与 context。' : '请启动 OrbStack 或 Docker Engine。'}</p>
      {resource.data.detail && <pre className="output">{resource.data.detail}</pre>}
      <a className="text-link" href="https://docs.docker.com/get-started/get-docker/" target="_blank" rel="noreferrer">查看安装文档 <ChevronRight size={15}/></a>
    </Empty></section>}
    {ready && <section className="card">
      <CardTitle icon={Box} title={'实例列表 · ' + resource.data.containers.length}/>
      {usage.error && <div className="section-note">资源采样失败：{usage.error}</div>}
      {!resource.data.containers.length && <Empty icon={Box} title="当前没有运行或停止的容器"/>}
      {resource.data.containers.map(item => {
        const running = item.State === 'running'
        const stats = usage.data?.[item.ID]
        return <div className="entry Docker" key={item.ID}>
          <span className="metric-icon slate"><Box size={17}/></span>
          <div className="entry-text"><strong>{item.Names}</strong><small>{item.Image} · {item.Status}</small></div>
          <div className="resource-text">{stats && <><span>CPU {stats.CPUPerc}</span><span>MEM {stats.MemUsage}</span></>}</div>
          <Badge tone={running ? 'good' : item.State === 'exited' ? 'neutral' : 'warning'}>{running ? '运行中' : item.State}</Badge>
          <div className="row-actions">
            <Button icon={FileText} title="日志" aria-label={'查看日志 ' + item.Names} disabled={busy} onClick={() => {setLog(''); setDialog({item, action: 'logs'}); operate(item, 'logs')}}/>
            <Button icon={SquareTerminal} title="进入容器终端" aria-label={'进入容器 ' + item.Names} disabled={!running || busy} onClick={() => operate(item, 'terminal')}/>
            {running ? <>
              <Button icon={RefreshCw} title="重启" aria-label={'重启 ' + item.Names} onClick={() => {setError(''); setDialog({item, action: 'restart'})}}/>
              <Button icon={Square} variant="danger" title="停止" aria-label={'停止 ' + item.Names} onClick={() => {setError(''); setDialog({item, action: 'stop'})}}/>
            </> : <Button icon={Play} title="启动" aria-label={'启动 ' + item.Names} disabled={busy} onClick={() => operate(item, 'start')}/>}
          </div>
        </div>
      })}
    </section>}
    {dialog && <Modal title={dialog.action === 'logs' ? dialog.item.Names + ' · 容器日志' : actions[dialog.action] + '容器'} onClose={() => setDialog(null)}>
      {dialog.action === 'logs' ? <><pre className="output logs">{busy ? '正在读取…' : log}</pre><Button icon={RefreshCw} disabled={busy} onClick={() => operate(dialog.item, 'logs')}>刷新日志</Button></> :
        <><p>确认{actions[dialog.action]}「{dialog.item.Names}」？</p><div className="form-actions"><Button onClick={() => setDialog(null)}>取消</Button><Button variant="danger solid" disabled={busy} onClick={() => operate(dialog.item, dialog.action)}>{actions[dialog.action]}</Button></div></>}
      <ErrorNotice>{error}</ErrorNotice>
    </Modal>}
  </div>
}

export function SSHPage({openTerminal}) {
  const resource = useResource('/ssh')
  const [editing, setEditing] = useState(null)
  const [removing, setRemoving] = useState('')
  const [form, setForm] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  function edit(entry) {
    setError('')
    setEditing(entry || {})
    setForm(entry || {alias: '', hostname: '', user: '', port: ''})
  }
  async function action(mode, item = editing) {
    setBusy(true)
    setError('')
    const alias = item?.alias ? '/' + encodeURIComponent(item.alias) : ''
    try {
      if (mode === 'connect') openTerminal(await api('/ssh' + alias + '/connect', {method: 'POST'}))
      else if (mode === 'remove') await api('/ssh' + alias, {method: 'DELETE'})
      else await api('/ssh' + alias, {method: alias ? 'PUT' : 'POST', body: {...form, hostname: form.hostname || form.alias, port: form.port ? Number(form.port) : null}})
      setEditing(null)
      setRemoving('')
      resource.reload()
    } catch (e) {setError(e.message)}
    finally {setBusy(false)}
  }
  return <div className="page">
    <PageTitle title="SSH 主机">
      <Button icon={RefreshCw} aria-label="刷新 SSH 配置" onClick={resource.reload}/>
      <Button icon={Plus} variant="primary" onClick={() => edit()}>添加主机</Button>
    </PageTitle>
    <ErrorNotice>{resource.error || (!editing && !removing && error)}</ErrorNotice>
    <section className="card">
      <CardTitle icon={KeyRound} title="OpenSSH 连接清单"/>
      {!resource.data && !resource.error && <Loading/>}
      {resource.data?.length === 0 && <Empty icon={KeyRound} title="还没有配置 SSH 主机"><Button icon={Plus} onClick={() => edit()}>添加主机</Button></Empty>}
      {resource.data?.map(item => <div className="entry" key={item.alias}>
        <span className="metric-icon slate"><KeyRound size={17}/></span>
        <div className="entry-text">
          <button className="entry-link" disabled={busy} onClick={() => action('connect', item)}>{item.alias}</button>
          <small className="mono" title={item.source}>{item.user ? item.user + '@' : ''}{item.hostname || item.alias}{item.port ? ':' + item.port : ''}</small>
        </div>
        {!item.editable && <Badge>继承自 ~/.ssh/config</Badge>}
        <div className="row-actions">
          <Button icon={SquareTerminal} disabled={busy} onClick={() => action('connect', item)}>终端连接</Button>
          {item.editable && <>
            <Button icon={Pencil} aria-label={'编辑 ' + item.alias} onClick={() => edit(item)}/>
            <Button icon={Trash2} variant="danger" aria-label={'删除 ' + item.alias} onClick={() => {setError(''); setRemoving(item.alias)}}/>
          </>}
        </div>
      </div>)}
    </section>
    {editing && <Modal title={editing.alias ? '编辑 SSH 主机' : '添加 SSH 主机'} onClose={() => setEditing(null)}>
      <form className="form" onSubmit={event => {event.preventDefault(); action('save')}}>
        {[['alias', '别名', 'dev-server'], ['hostname', '主机名或 IP', '留空时使用别名'], ['user', '用户名', '默认当前用户'], ['port', '端口', '默认 22']].map(([key, label, placeholder]) =>
          <label key={key}>{label}<input value={form[key] || ''} onChange={event => setForm(state => ({...state, [key]: event.target.value}))}
            placeholder={placeholder} required={key === 'alias'} autoFocus={key === 'alias'} type={key === 'port' ? 'number' : 'text'} min={1} max={65535}/></label>)}
        <ErrorNotice>{error}</ErrorNotice>
        <div className="form-actions"><Button onClick={() => setEditing(null)}>取消</Button><button className="button primary" disabled={busy}>保存配置</button></div>
      </form>
    </Modal>}
    {removing && <Modal title="删除 SSH 配置" onClose={() => setRemoving('')}>
      <p>确认删除「{removing}」在 ~/.ssh/config 中的条目？</p>
      <ErrorNotice>{error}</ErrorNotice>
      <div className="form-actions">
        <Button onClick={() => setRemoving('')}>取消</Button>
        <Button variant="danger solid" disabled={busy} onClick={() => action('remove', {alias: removing})}>删除配置</Button>
      </div>
    </Modal>}
  </div>
}

export function NetworkPage() {
  const {data, error, reload} = useResource('/network', 12000)
  const [target, setTarget] = useState('')
  const [port, setPort] = useState(443)
  const [mode, setMode] = useState('ping')
  const [result, setResult] = useState(null)
  const [probeError, setProbeError] = useState('')
  const [busy, setBusy] = useState(false)
  const [all, setAll] = useState(false)

  const mesh = data?.easytier
  const tailscale = data?.tailscale
  const nodebaby = data?.nodebaby

  async function probe(event) {
    event.preventDefault()
    setProbeError('')
    setBusy(true)
    setResult(null)
    try {setResult(await api('/network/probe', {method: 'POST', body: {target, port: Number(port), mode}}))}
    catch (e) {setProbeError(e.message)}
    finally {setBusy(false)}
  }

  function prefillPing(ip, probeMode = 'ping') {
    setMode(probeMode)
    setTarget(ip)
    document.getElementById('probe-target')?.scrollIntoView({block: 'center', behavior: 'smooth'})
  }

  const onlineTsPeers = tailscale?.peers?.filter(p => p.online) || []

  return <div className="page">
    <PageTitle title="组网与网络">
      <a className="button" href="http://et.home.arpa" target="_blank" rel="noreferrer">
        EasyTier 拓扑面板 <ArrowUpRight size={15}/>
      </a>
      <Button icon={RefreshCw} onClick={reload}>刷新状态</Button>
    </PageTitle>
    <ErrorNotice>{error}</ErrorNotice>

    {/* 主力第一层：自建 Home-Mesh (EasyTier) */}
    <section className="card primary-mesh-card">
      <CardTitle icon={Shield} title="主力组网 · Home-Mesh (EasyTier)">
        <div className="actions">
          <span className="tier-pill primary">主力 · Tier 1</span>
          {mesh && <Badge tone={mesh.state === 'Running' ? 'good' : 'warning'}>
            {mesh.state === 'Running' ? `运行中 · ${mesh.peers.length + 1} 节点` : mesh.state}
          </Badge>}
        </div>
      </CardTitle>
      {!data && !error && <Loading/>}
      {mesh && <>
        <div className="mesh-overview-bar">
          <div>
            <span className="meta-kicker">本机虚拟地址</span>
            <strong className="mono">{mesh.cidr || mesh.ipv4 || '—'}</strong>
          </div>
          <div>
            <span className="meta-kicker">节点主机名</span>
            <strong className="mono">{mesh.hostname || 'mac-mini-beijing'}</strong>
          </div>
          <div>
            <span className="meta-kicker">子网路由宣告</span>
            <strong className="mono">{mesh.proxy_cidrs?.length ? mesh.proxy_cidrs.join(', ') : '未开启'}</strong>
          </div>
          <div>
            <span className="meta-kicker">NAT 类型 / 内核</span>
            <strong className="mono">{[mesh.nat, mesh.version?.split('-')[0]].filter(Boolean).join(' · ') || '—'}</strong>
          </div>
        </div>
        {mesh.peers.length === 0 ? (
          <Empty icon={Network} title="当前未发现对等节点"/>
        ) : (
          <div className="mesh-peer-list">
            {mesh.peers.map(peer => {
              const isP2P = peer.cost?.toLowerCase() === 'p2p'
              return <div className="entry mesh-peer-row" key={peer.ipv4 || peer.hostname}>
                <div className="entry-text">
                  <div className="peer-title-row">
                    <strong>{peer.hostname}</strong>
                    <Badge tone={isP2P ? 'good' : 'warning'}>{isP2P ? 'P2P 直连' : (peer.cost || '中继')}</Badge>
                    {peer.tunnel && <span className="mono proto-tag">{peer.tunnel}</span>}
                  </div>
                  <small className="mono">
                    {peer.cidr}
                    {peer.proxy_cidrs?.length ? ` · 路由 ${peer.proxy_cidrs.join(', ')}` : ''}
                    {(peer.rx || peer.tx) ? ` · ↓ ${peer.rx || '0'} / ↑ ${peer.tx || '0'}` : ''}
                  </small>
                </div>
                <div className="peer-metrics mono">
                  {peer.lat_ms && <span className="lat-pill">{Number(peer.lat_ms).toFixed(1)} ms</span>}
                  {peer.loss && <small>丢包 {peer.loss}</small>}
                </div>
                <Button icon={Activity} title="Ping 探测" aria-label={'检测 ' + peer.hostname} onClick={() => prefillPing(peer.ipv4, 'ping')}/>
              </div>
            })}
          </div>
        )}
      </>}
    </section>

    {/* 辅助与兜底组网 + 诊断工具 */}
    <div className="network-grid">
      <div className="backup-stack">
        <details className="card collapsible-card" open={false}>
          <summary className="card-summary">
            <div className="summary-left">
              <Layers size={17}/>
              <div>
                <strong>第一备用 · Tailscale</strong>
                <small className="mono">{tailscale?.ips?.[0] || '100.66.1.0/24'} · 在线 {onlineTsPeers.length}/{tailscale?.peers?.length || 0}</small>
              </div>
            </div>
            <div className="summary-right">
              <span className="tier-pill">备用 · Tier 2</span>
              {tailscale && <Badge tone={tailscale.state === 'Running' ? 'good' : 'neutral'}>{tailscale.state === 'Running' ? '待命在线' : tailscale.state}</Badge>}
              <ChevronDown size={16} className="summary-chevron"/>
            </div>
          </summary>
          <div className="collapsible-body">
            {tailscale?.health?.length > 0 && <div className="notice warning">{tailscale.health.join(' · ')}</div>}
            {tailscale?.peers?.map(peer => <div className="entry" key={peer.dns || peer.name}>
              <div className="entry-text">
                <strong>{peer.name}</strong>
                <small className="mono">{peer.ips[0]}{peer.endpoint ? ' · 直连 ' + peer.endpoint : peer.active && peer.relay ? ' · DERP ' + peer.relay : ''}</small>
              </div>
              <Badge tone={peer.online ? 'good' : 'neutral'}>{peer.online ? '在线' : '离线'}</Badge>
              <Button icon={Activity} title="Tailscale Ping" aria-label={'检测 ' + peer.name} onClick={() => prefillPing(peer.ips?.[0] || peer.name, 'tailping')}/>
            </div>)}
          </div>
        </details>

        <section className="card aux-card">
          <CardTitle icon={Radio} title="应急兜底 · 节点小宝">
            <div className="actions">
              <span className="tier-pill muted">兜底 · Tier 3</span>
              {nodebaby && <Badge tone={nodebaby.running ? 'good' : 'neutral'}>{nodebaby.running ? '守护运行中' : nodebaby.available ? '未运行' : '未安装'}</Badge>}
            </div>
          </CardTitle>
          <div className="aux-body">
            <p>仅在主备组网均不可达时作为极端异网穿透兜底，不参与日常分流。</p>
            {nodebaby?.ips?.length > 0 && <div className="mono aux-ips">虚拟接口：{nodebaby.ips.join(' · ')}</div>}
          </div>
        </section>
      </div>

      <section className="card">
        <CardTitle icon={Activity} title="链路连通性诊断"/>
        <form className="form probe" onSubmit={probe}>
          <div className="probe-row">
            <label>探测协议
              <select value={mode} onChange={e => setMode(e.target.value)}>
                <option value="ping">ICMP Ping</option>
                <option value="tcp">TCP 端口握手</option>
                <option value="tailping" disabled={!tailscale?.available}>Tailscale Ping</option>
                <option value="netcheck" disabled={!tailscale?.available}>Tailscale Netcheck</option>
              </select>
            </label>
            {mode === 'tcp' && <label>目标端口
              <input type="number" min="1" max="65535" required value={port} onChange={e => setPort(e.target.value)}/>
            </label>}
          </div>
          {mode !== 'netcheck' && <label>目标主机或 IP
            <input id="probe-target" placeholder="例如 10.88.1.1 或 10.88.1.10" value={target} required onChange={e => setTarget(e.target.value)}/>
          </label>}
          <button className="button primary" disabled={busy}>{busy ? '正在探测…' : '执行探测'}</button>
          <ErrorNotice>{probeError}</ErrorNotice>
          {result && <div className="probe-result">
            <Badge tone={result.ok ? 'good' : 'bad'}>{result.ok ? '探测可达' : '探测失败'}</Badge>
            <pre className="output">{result.output}</pre>
          </div>}
        </form>
      </section>
    </div>

    {data && <>
      <details className="card collapsible-card" open={false}>
        <summary className="card-summary">
          <div className="summary-left">
            <Cable size={17}/>
            <div><strong>本机网络接口</strong><small>共 {data.interfaces.length} 个物理与虚拟接口</small></div>
          </div>
          <ChevronDown size={16} className="summary-chevron"/>
        </summary>
        <div className="collapsible-body">
          {data.interfaces.map(item => <div className="entry interface-row" key={item.name}>
            <div className="entry-text"><strong className="mono">{item.name}</strong><small className="mono">{item.addresses.join(' · ') || '无 IP 地址'}</small></div>
            <span className="resource-text">↓ {bytes(item.rx)}　↑ {bytes(item.tx)}</span>
            <Badge tone={item.up ? 'good' : 'neutral'}>{item.up ? 'UP' : 'DOWN'}</Badge>
          </div>)}
        </div>
      </details>

      <section className="card">
        <CardTitle title={'活跃套接字 · ' + data.connections.length}/>
        {data.note && <p className="section-note">{data.note}</p>}
        <div className="table-scroll">
          <table>
            <thead><tr><th>协议</th><th>本地监听 / 源地址</th><th>远端地址</th><th>状态</th><th>PID</th></tr></thead>
            <tbody>
              {data.connections.slice(0, all ? undefined : 15).map((item, i) => (
                <tr key={i}><td>{item.protocol}</td><td>{item.local}</td><td>{item.remote || '—'}</td><td>{item.state || '—'}</td><td>{item.pid || '—'}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        {data.connections.length > 15 && <div className="table-more"><Button onClick={() => setAll(!all)}>{all ? '收起列表' : `展开全部 (${data.connections.length})`}</Button></div>}
      </section>
    </>}
  </div>
}
