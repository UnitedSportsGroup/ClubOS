// A "designed" signed copy: instead of the plain typeset PDF, a native e-Sign
// template may carry a designed PDF of the SAME words with empty slots, and the
// signed copy is that PDF with the answers and signatures stamped in.
//
// The designed PDF is built outside ClubOS from the same source as the template
// words, so it is only used while it still matches them: `esignDesignKey()` is
// stored with the upload and compared at signing time. Edit the template's words
// without re-uploading the design and the signed copy falls back to the plain
// typeset version, which always carries the current words.
export interface EsignDesignSlot { page: number; x: number; y: number; w: number; h: number; size?: number; lines?: number }
export interface EsignDesignLayout { pageCount: number; slots: Record<string, EsignDesignSlot> }

function stable(v: any): any {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === "object") {
    const out: Record<string, any> = {};
    for (const k of Object.keys(v).sort()) out[k] = stable(v[k]);
    return out;
  }
  return v;
}

/** The text a design was built for: the template's words and its form's keys, key order ignored. */
export function esignDesignKey(content: unknown, form: unknown): string {
  const keys = Array.isArray(form) ? form.map((f: any) => String(f?.key ?? "")) : [];
  return JSON.stringify(stable({ content, formKeys: keys }));
}

/** Slot names on the signature boxes (form answers use the form field's own key). */
export const ESIGN_DESIGN_BOX_SLOTS = [
  "sg_club_name", "sg_club_date", "sg_club_sig",
  "sg_player_name", "sg_player_date", "sg_player_sig",
  "sg_guardian_name", "sg_guardian_date", "sg_guardian_sig",
] as const;
