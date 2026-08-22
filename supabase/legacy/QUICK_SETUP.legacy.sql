-- DEPRECATED / HISTORICAL REFERENCE ONLY / DO NOT EXECUTE.
--
-- Snapshot of the former root QUICK_SETUP.sql retained for archaeology.
-- It is not the canonical schema, is not an ordered migration, and can
-- recreate legacy tables that are outside the current server-only backend.
-- Use ../migrations/ and follow ../README.md instead.
-- =====================================================
-- GM FORGE WEB - SUPABASE SETUP COMPLETO
-- Copie e cole TUDO de uma vez no SQL Editor
-- =====================================================

-- 1. CRIAR TABELAS
-- =====================================================

CREATE TABLE IF NOT EXISTS campaigns (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES auth.users NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  cover_url TEXT,
  players INTEGER DEFAULT 4,
  progress INTEGER DEFAULT 0,
  next_session TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS npcs (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES auth.users NOT NULL,
  campaign_id BIGINT REFERENCES campaigns ON DELETE CASCADE,
  name TEXT NOT NULL,
  avatar TEXT DEFAULT '🧙',
  type TEXT NOT NULL CHECK (type IN ('Aliado', 'Inimigo', 'Boss')),
  level INTEGER DEFAULT 1 CHECK (level >= 1 AND level <= 20),
  description TEXT,
  strength INTEGER DEFAULT 0 CHECK (strength >= 0 AND strength <= 5),
  skill INTEGER DEFAULT 0 CHECK (skill >= 0 AND skill <= 5),
  resistance INTEGER DEFAULT 0 CHECK (resistance >= 0 AND resistance <= 5),
  armor INTEGER DEFAULT 0 CHECK (armor >= 0 AND armor <= 5),
  firepower INTEGER DEFAULT 0 CHECK (firepower >= 0 AND firepower <= 5),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mestre_snapshots (
  id BIGSERIAL PRIMARY KEY,
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users ON DELETE CASCADE,
  slot TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  UNIQUE (owner_id, slot)
);

-- Migração segura para instalações legadas. Linhas antigas ficam sem owner_id
-- e, portanto, inacessíveis pelas políticas abaixo até revisão manual.
ALTER TABLE mestre_snapshots
  ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES auth.users ON DELETE CASCADE;
ALTER TABLE mestre_snapshots
  ALTER COLUMN owner_id SET DEFAULT auth.uid();
ALTER TABLE mestre_snapshots
  DROP CONSTRAINT IF EXISTS mestre_snapshots_slot_key;

CREATE UNIQUE INDEX IF NOT EXISTS mestre_snapshots_owner_slot_idx
  ON mestre_snapshots(owner_id, slot);

CREATE TABLE IF NOT EXISTS mestre_admin_vaults (
  id BIGSERIAL PRIMARY KEY,
  owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users ON DELETE CASCADE,
  slot TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  UNIQUE (owner_id, slot)
);

ALTER TABLE mestre_admin_vaults
  ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES auth.users ON DELETE CASCADE;
ALTER TABLE mestre_admin_vaults
  ALTER COLUMN owner_id SET DEFAULT auth.uid();
ALTER TABLE mestre_admin_vaults
  DROP CONSTRAINT IF EXISTS mestre_admin_vaults_slot_key;

CREATE UNIQUE INDEX IF NOT EXISTS mestre_admin_vaults_owner_slot_idx
  ON mestre_admin_vaults(owner_id, slot);

-- 2. CRIAR INDEXES
-- =====================================================

CREATE INDEX IF NOT EXISTS campaigns_user_id_idx ON campaigns(user_id);
CREATE INDEX IF NOT EXISTS campaigns_created_at_idx ON campaigns(created_at DESC);
CREATE INDEX IF NOT EXISTS npcs_user_id_idx ON npcs(user_id);
CREATE INDEX IF NOT EXISTS npcs_campaign_id_idx ON npcs(campaign_id);
CREATE INDEX IF NOT EXISTS mestre_snapshots_updated_at_idx ON mestre_snapshots(updated_at DESC);
CREATE INDEX IF NOT EXISTS mestre_admin_vaults_updated_at_idx ON mestre_admin_vaults(updated_at DESC);

-- 3. HABILITAR ROW LEVEL SECURITY
-- =====================================================

ALTER TABLE campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE npcs ENABLE ROW LEVEL SECURITY;
ALTER TABLE mestre_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE mestre_admin_vaults ENABLE ROW LEVEL SECURITY;

-- 4. CRIAR POLICIES - CAMPAIGNS
-- =====================================================

DROP POLICY IF EXISTS "campaigns_select_policy" ON campaigns;
DROP POLICY IF EXISTS "campaigns_insert_policy" ON campaigns;
DROP POLICY IF EXISTS "campaigns_update_policy" ON campaigns;
DROP POLICY IF EXISTS "campaigns_delete_policy" ON campaigns;

CREATE POLICY "campaigns_select_policy"
  ON campaigns FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "campaigns_insert_policy"
  ON campaigns FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "campaigns_update_policy"
  ON campaigns FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "campaigns_delete_policy"
  ON campaigns FOR DELETE
  USING (auth.uid() = user_id);

-- 5. CRIAR POLICIES - NPCS
-- =====================================================

DROP POLICY IF EXISTS "npcs_select_policy" ON npcs;
DROP POLICY IF EXISTS "npcs_insert_policy" ON npcs;
DROP POLICY IF EXISTS "npcs_update_policy" ON npcs;
DROP POLICY IF EXISTS "npcs_delete_policy" ON npcs;

CREATE POLICY "npcs_select_policy"
  ON npcs FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "npcs_insert_policy"
  ON npcs FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "npcs_update_policy"
  ON npcs FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "npcs_delete_policy"
  ON npcs FOR DELETE
  USING (auth.uid() = user_id);

-- 6. CRIAR POLICIES - SNAPSHOTS
-- =====================================================

DROP POLICY IF EXISTS "mestre_snapshots_select_policy" ON mestre_snapshots;
DROP POLICY IF EXISTS "mestre_snapshots_insert_policy" ON mestre_snapshots;
DROP POLICY IF EXISTS "mestre_snapshots_update_policy" ON mestre_snapshots;
DROP POLICY IF EXISTS "mestre_snapshots_delete_policy" ON mestre_snapshots;

CREATE POLICY "mestre_snapshots_select_policy"
  ON mestre_snapshots FOR SELECT
  USING (auth.uid() IS NOT NULL AND auth.uid() = owner_id);

CREATE POLICY "mestre_snapshots_insert_policy"
  ON mestre_snapshots FOR INSERT
  WITH CHECK (auth.uid() IS NOT NULL AND auth.uid() = owner_id);

CREATE POLICY "mestre_snapshots_update_policy"
  ON mestre_snapshots FOR UPDATE
  USING (auth.uid() IS NOT NULL AND auth.uid() = owner_id)
  WITH CHECK (auth.uid() IS NOT NULL AND auth.uid() = owner_id);

CREATE POLICY "mestre_snapshots_delete_policy"
  ON mestre_snapshots FOR DELETE
  USING (auth.uid() IS NOT NULL AND auth.uid() = owner_id);

DROP POLICY IF EXISTS "mestre_admin_vaults_select_policy" ON mestre_admin_vaults;
DROP POLICY IF EXISTS "mestre_admin_vaults_insert_policy" ON mestre_admin_vaults;
DROP POLICY IF EXISTS "mestre_admin_vaults_update_policy" ON mestre_admin_vaults;
DROP POLICY IF EXISTS "mestre_admin_vaults_delete_policy" ON mestre_admin_vaults;

CREATE POLICY "mestre_admin_vaults_select_policy"
  ON mestre_admin_vaults FOR SELECT
  USING (auth.uid() IS NOT NULL AND auth.uid() = owner_id);

CREATE POLICY "mestre_admin_vaults_insert_policy"
  ON mestre_admin_vaults FOR INSERT
  WITH CHECK (auth.uid() IS NOT NULL AND auth.uid() = owner_id);

CREATE POLICY "mestre_admin_vaults_update_policy"
  ON mestre_admin_vaults FOR UPDATE
  USING (auth.uid() IS NOT NULL AND auth.uid() = owner_id)
  WITH CHECK (auth.uid() IS NOT NULL AND auth.uid() = owner_id);

CREATE POLICY "mestre_admin_vaults_delete_policy"
  ON mestre_admin_vaults FOR DELETE
  USING (auth.uid() IS NOT NULL AND auth.uid() = owner_id);

-- 7. TRIGGER DE UPDATED_AT
-- =====================================================

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS campaigns_set_updated_at ON campaigns;
CREATE TRIGGER campaigns_set_updated_at
BEFORE UPDATE ON campaigns
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS npcs_set_updated_at ON npcs;
CREATE TRIGGER npcs_set_updated_at
BEFORE UPDATE ON npcs
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS mestre_snapshots_set_updated_at ON mestre_snapshots;
CREATE TRIGGER mestre_snapshots_set_updated_at
BEFORE UPDATE ON mestre_snapshots
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS mestre_admin_vaults_set_updated_at ON mestre_admin_vaults;
CREATE TRIGGER mestre_admin_vaults_set_updated_at
BEFORE UPDATE ON mestre_admin_vaults
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

-- =====================================================
-- SETUP COMPLETO! ✅
-- 
-- Próximo passo:
-- 1. Copiar Project URL + anon key
-- 2. Definir VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY e VITE_SUPABASE_TABLE
-- 3. Revisar/migrar linhas legadas sem owner_id antes de qualquer sync remoto.
-- O frontend mantém o sync remoto desativado até a integração autenticada ser
-- revalidada. Slots não são segredos e nunca substituem autenticação/RLS.
-- =====================================================
