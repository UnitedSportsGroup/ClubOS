-- Academy: pay straight after signing the player agreement (24 Dec 2026).
-- Additive, nullable, no default: NULL = "no early-bird ladder" (the flat 5%
-- full-year discount stays) and "no agreement belongs to this programme".
ALTER TABLE programs ADD COLUMN IF NOT EXISTS full_year_discount_tiers jsonb;
ALTER TABLE programs ADD COLUMN IF NOT EXISTS agreement_template_id integer;
