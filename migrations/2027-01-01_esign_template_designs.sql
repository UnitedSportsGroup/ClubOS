-- A designed PDF a native e-Sign template's signed copies are stamped onto
-- (shared/esign-design.ts). One per template; replaced whenever the design is
-- rebuilt. `content_key` is the words + form keys it was built for: a signed copy
-- uses the design only while that still matches the template.
CREATE TABLE IF NOT EXISTS esign_template_designs (
  template_id integer PRIMARY KEY REFERENCES esign_templates(id) ON DELETE CASCADE,
  content_key text NOT NULL,
  pdf_b64 text NOT NULL,
  layout jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT esign_template_designs_pdf_present CHECK (length(pdf_b64) > 1000)
);
ALTER TABLE esign_template_designs ENABLE ROW LEVEL SECURITY;
