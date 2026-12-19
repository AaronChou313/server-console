import React, {useEffect, useId, useState} from 'react'
import {Activity, ArrowDown, ArrowRight, ArrowUp, ArrowUpRight, Box, Clock3, Compass, Cpu, KeyRound, Monitor, Network, ShieldCheck, SquareTerminal} from 'lucide-react'
import {bytes, uptime} from './api'
import {Badge, CardTitle, ErrorNotice, PageTitle} from './ui'

function chartPoints(values, max, width, height) {
  return values.map((value, index) => [
    width - (values.length - 1 - index) * width / 39,
    height * (1 - Math.max(0, Math.min(1, value / max))),
  ]).map(point => point.map(n => n.toFixed(1)).join(','))
}

function StatCell({label, value, sub, bar}) {
  return <div className="telemetry-cell">
    <span className="telemetry-label">{label}</span>
    <strong className="telemetry-value">{value}</strong>
    <span className="telemetry-sub">{sub}</span>
    {bar !== undefined && <div className="meter" aria-hidden="true"><i style={{transform: `scaleX(${Math.min(1, Math.max(0, bar / 100))})`}}/></div>}
  </div>
}

export default function Overview({data, error, go}) {
  const [samples, setSamples] = useState([])
  const [metric, setMetric] = useState('usage')
  const gradient = useId()
  useEffect(() => {
    if (data) setSamples(items => [...items.slice(-39), data])
  }, [data])

  const cpu = samples.map(s => s.cpu), memory = samples.map(s => s.memory.percent)
  const down = samples.map(s => s.net.down), up = samples.map(s => s.net.up)
  const netMax = Math.max(1024, ...down, ...up)
  const lines = metric === 'usage' ? [cpu, memory] : [down, up]
  const labels = metric === 'usage' ? ['CPU 负载', '内存占用'] : ['下行速率', '上行速率']
  const max = metric === 'usage' ? 100 : netMax
  const series = lines.map(values => chartPoints(values, max, 640, 180))

  return <div className="page overview">
    <PageTitle title="系统概览">
      <Badge tone={error ? 'bad' : data ? 'good' : 'neutral'}>
        {error ? '采样中断' : data ? '实时遥测 · 3s' : '正在连接'}
      </Badge>
    </PageTitle>
    <ErrorNotice>{error}</ErrorNotice>

    <section className="card telemetry-strip" aria-label="实时主机指标">
      <StatCell
        label="处理器负载"
        value={data ? data.cpu.toFixed(1) + '%' : '—'}
        sub={data ? `${data.cores} 逻辑核心 · ${data.arch}` : '等待采样'}
        bar={data?.cpu}
      />
      <StatCell
        label="物理内存"
        value={data ? data.memory.percent.toFixed(1) + '%' : '—'}
        sub={data ? `${bytes(data.memory.used)} / ${bytes(data.memory.total)}` : '等待采样'}
        bar={data?.memory.percent}
      />
      <StatCell
        label="宗卷存储"
        value={data ? data.disk.percent.toFixed(1) + '%' : '—'}
        sub={data ? `已用 ${bytes(data.disk.used)} / ${bytes(data.disk.total)}` : '等待采样'}
        bar={data?.disk.percent}
      />
      <StatCell
        label="实时吞吐"
        value={data ? <><ArrowDown size={16}/>{bytes(data.net.down)}<small>/s</small></> : '—'}
        sub={data ? <span className="inline-rate"><ArrowUp size={13}/>上行 {bytes(data.net.up)}/s · 累计 ↓{bytes(data.net.rx)}</span> : '等待采样'}
      />
    </section>

    <div className="overview-grid">
      <section className="card chart-panel">
        <CardTitle icon={Activity} title="两分钟时序曲线">
          <div className="segments">
            <button className={metric === 'usage' ? 'selected' : ''} onClick={() => setMetric('usage')}>计算与内存</button>
            <button className={metric === 'network' ? 'selected' : ''} onClick={() => setMetric('network')}>网络吞吐</button>
          </div>
        </CardTitle>
        <div className="legend">
          <span><i/>{labels[0]}</span>
          <span><i/>{labels[1]}</span>
        </div>
        <div className="chart">
          <div className="axis-y">
            {[1, .75, .5, .25, 0].map(n => <span key={n}>{metric === 'usage' ? n * 100 + '%' : bytes(n * max, 0) + '/s'}</span>)}
          </div>
          <div className="plot">
            <svg viewBox="0 0 640 180" preserveAspectRatio="none" role="img" aria-label={'最近两分钟的' + labels.join('和') + '趋势'}>
              <defs>
                <linearGradient id={gradient} x2="0" y2="1" gradientUnits="objectBoundingBox">
                  <stop stopColor="var(--accent)" stopOpacity=".16"/>
                  <stop offset="1" stopColor="var(--accent)" stopOpacity="0"/>
                </linearGradient>
              </defs>
              {[0, 45, 90, 135, 180].map(y => <line key={y} x1="0" y1={y} x2="640" y2={y} className="grid-line"/>)}
              {series[0].length > 1 && <polygon fill={`url(#${gradient})`} points={series[0][0].split(',')[0] + ',180 ' + series[0].join(' ') + ' 640,180'}/>}
              {series.map((points, i) => <polyline key={i} points={points.join(' ')} className={'series s' + i} vectorEffect="non-scaling-stroke"/>)}
            </svg>
            {samples.length < 2 && <span className="chart-wait">正在建立采样基线…</span>}
          </div>
          <div className="axis-x"><span>-120s</span><span>-60s</span><span>现在</span></div>
        </div>
      </section>

      <section className="card host-panel">
        <CardTitle icon={Monitor} title="节点身份与组网"/>
        <div className="host-identity">
          <span className="host-icon"><Monitor size={22}/></span>
          <div>
            <strong>{data?.hostname || 'mac-mini-beijing'}</strong>
            <p>{data?.os || 'macOS'} · 内网算力与控制节点</p>
          </div>
        </div>
        <dl className="details">
          <div><dt><ShieldCheck size={15}/>主力组网 (Home-Mesh)</dt><dd className="mono">{data?.mesh_ip || '未接入'}</dd></div>
          <div><dt><Network size={15}/>北京局域网 IPv4</dt><dd className="mono">{data?.ip || '—'}</dd></div>
          <div><dt><Cpu size={15}/>芯片架构</dt><dd className="mono">{data?.arch || '—'}</dd></div>
          <div><dt><Clock3 size={15}/>连续运行</dt><dd>{uptime(data?.uptime)}</dd></div>
        </dl>
        <div className="host-links">
          <button className="text-link" onClick={() => go('network')}>查看三级组网拓扑 <ArrowRight size={14}/></button>
        </div>
      </section>
    </div>

    <section className="quick-bar" aria-label="常用工作流">
      <button className="quick-action" onClick={() => go('terminal')}>
        <SquareTerminal size={18}/>
        <div><strong>持久终端</strong><small>Zellij · Codex · Antigravity</small></div>
        <ArrowRight size={15}/>
      </button>
      <button className="quick-action" onClick={() => go('ssh')}>
        <KeyRound size={18}/>
        <div><strong>SSH 主机</strong><small>内网节点快捷连接与密钥管理</small></div>
        <ArrowRight size={15}/>
      </button>
      <button className="quick-action" onClick={() => go('docker')}>
        <Box size={18}/>
        <div><strong>容器管理</strong><small>Docker / OrbStack 容器状态与日志</small></div>
        <ArrowRight size={15}/>
      </button>
      {import.meta.env.VITE_HOME_URL && <a className="quick-action" href={import.meta.env.VITE_HOME_URL} target="_blank" rel="noreferrer">
        <Compass size={18}/>
        <div><strong>应用主页</strong><small>打开独立应用与服务导航</small></div>
        <ArrowUpRight size={15}/>
      </a>}
    </section>
  </div>
}
