import { cleanup, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SnapshotControlPanel } from './SnapshotControlPanel'
import { AppStoreProvider } from '@/store/AppStore'

vi.mock('@/lib/db', () => ({
  loadSnapshotFromDB: vi.fn().mockResolvedValue(null),
  saveSnapshotToDB: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/storage', () => ({
  loadSnapshot: vi.fn().mockReturnValue(null),
}))

describe('SnapshotControlPanel', () => {
  beforeEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('mantem backups locais e nao oferece o sync remoto inseguro', async () => {
    render(
      <AppStoreProvider>
        <SnapshotControlPanel />
      </AppStoreProvider>,
    )

    expect(await screen.findByText(/sync remoto legado por slot foi desativado/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Exportar snapshot/i })).toBeInTheDocument()
    expect(screen.getByText(/Importar snapshot/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /nuvem/i })).not.toBeInTheDocument()
  })
})
