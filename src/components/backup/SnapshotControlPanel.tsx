import { useMemo, useState } from 'react'
import { Copy, Download, ShieldAlert, Upload } from 'lucide-react'
import { useAppStore } from '@/store/AppStore'
import { isAppSnapshot, normalizeSnapshot } from '@/lib/snapshot'
import { logError, logInfo } from '@/lib/logger'
import { safeClipboard } from '@/lib/clipboard'

export function SnapshotControlPanel() {
  const { state, replaceSnapshot } = useAppStore()
  const [feedback, setFeedback] = useState('')

  const summary = useMemo(
    () => ({
      campaigns: state.campaigns.length,
      scenes: state.scenes.length,
      characters: state.characters.length,
      combats: state.combats.length,
      notes: state.session.notes.length,
    }),
    [state],
  )

  const exportSnapshot = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `mestre3dt-snapshot-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`
    anchor.click()
    URL.revokeObjectURL(url)
    logInfo('backup:export', 'Snapshot exportado localmente')
    setFeedback('Snapshot exportado.')
  }

  const importSnapshot = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result))
        if (!isAppSnapshot(parsed)) {
          setFeedback('Arquivo invalido para restauracao.')
          return
        }
        replaceSnapshot(normalizeSnapshot(parsed))
        logInfo('backup:import', 'Snapshot importado localmente', { fileName: file.name })
        setFeedback('Snapshot restaurado com sucesso.')
      } catch (error) {
        logError('backup:import', error, { fileName: file.name })
        setFeedback('Falha ao ler o snapshot.')
      }
    }
    reader.readAsText(file)
  }

  const copySnapshot = async () => {
    try {
      await safeClipboard(JSON.stringify(state))
      setFeedback('Snapshot copiado para a area de transferencia.')
    } catch (error) {
      logError('backup:copy', error)
      setFeedback('Nao foi possivel copiar o snapshot.')
    }
  }

  return (
    <section className="rounded-3xl border border-white/10 bg-white/5 p-5">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-bold uppercase tracking-[0.24em] text-white">Backup da Mesa</h3>
          <p className="mt-1 text-sm text-text-muted">Exporte ou restaure um snapshot local da mesa.</p>
        </div>
      </div>

      <div className="mb-4 grid gap-3 md:grid-cols-5">
        <SummaryPill label="Campanhas" value={summary.campaigns} />
        <SummaryPill label="Cenas" value={summary.scenes} />
        <SummaryPill label="Personagens" value={summary.characters} />
        <SummaryPill label="Combates" value={summary.combats} />
        <SummaryPill label="Notas" value={summary.notes} />
      </div>

      <div className="mb-4 flex items-start gap-3 rounded-2xl border border-amber-300/25 bg-amber-300/10 px-4 py-3 text-sm text-amber-100" role="status">
        <ShieldAlert size={17} className="mt-0.5 shrink-0" />
        <span>O sync remoto legado por slot foi desativado por segurança. Backups locais continuam disponíveis abaixo.</span>
      </div>

      <div className="flex flex-wrap gap-3">
        <button onClick={exportSnapshot} className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-sm text-white transition hover:bg-black/30">
          <Download size={14} />
          Exportar snapshot
        </button>
        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-sm text-white transition hover:bg-black/30">
          <Upload size={14} />
          Importar snapshot
          <input type="file" accept="application/json" className="hidden" onChange={(event) => event.target.files?.[0] && importSnapshot(event.target.files[0])} />
        </label>
        <button onClick={copySnapshot} className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-sm text-white transition hover:bg-black/30">
          <Copy size={14} />
          Copiar JSON
        </button>
      </div>

      {feedback && <p className="mt-4 text-sm text-accent">{feedback}</p>}
    </section>
  )
}

function SummaryPill({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-black/20 px-3 py-3 text-center">
      <div className="text-[11px] uppercase tracking-[0.18em] text-text-muted">{label}</div>
      <div className="mt-1 text-lg font-bold text-white">{value}</div>
    </div>
  )
}
