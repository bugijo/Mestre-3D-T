import {
  createEmptyAdminVault,
  isAdminVaultState,
  normalizeAdminVaultState,
  type AdminVaultState,
} from '@/lib/adminSecurity'
import { logError } from '@/lib/logger'

export const ADMIN_VAULT_STORAGE_KEY = 'mestre3dt:admin-vault:v1'
export const ADMIN_VAULT_SYNC_KEY = 'mestre3dt:admin-vault:sync'

export function loadLocalAdminVault() {
  if (typeof window === 'undefined') return createEmptyAdminVault()
  try {
    const raw = window.localStorage.getItem(ADMIN_VAULT_STORAGE_KEY)
    if (!raw) return createEmptyAdminVault()
    const parsed = JSON.parse(raw) as unknown
    if (!isAdminVaultState(parsed)) return createEmptyAdminVault()
    return normalizeAdminVaultState(parsed)
  } catch (error) {
    logError('admin-vault:load-local', error)
    return createEmptyAdminVault()
  }
}

export function persistLocalAdminVault(vault: AdminVaultState) {
  try {
    window.localStorage.setItem(ADMIN_VAULT_STORAGE_KEY, JSON.stringify(vault))
  } catch (error) {
    logError('admin-vault:save-local', error)
  }
}

export function broadcastAdminVaultSync(reason: 'save' | 'clear' | 'refresh') {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(ADMIN_VAULT_SYNC_KEY, `${Date.now()}:${reason}`)
  } catch (error) {
    logError('admin-vault:broadcast-sync', error)
  }
}

export async function hydrateAdminVault() {
  return loadLocalAdminVault()
}

export async function persistAdminVault(vault: AdminVaultState) {
  const normalized = normalizeAdminVaultState(vault)
  persistLocalAdminVault(normalized)
  broadcastAdminVaultSync('save')
}

export function clearLocalAdminVault() {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(ADMIN_VAULT_STORAGE_KEY)
    broadcastAdminVaultSync('clear')
  } catch (error) {
    logError('admin-vault:clear-local', error)
  }
}
