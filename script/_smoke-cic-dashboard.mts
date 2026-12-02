// Function-level smoke of the CIC packages dashboard against the real database,
// before a deploy: every SQL string runs once. Makes one probe booking, marks
// its deposit paid by hand (no card), walks squad → register → proof → parents
// → staff, then deletes everything it made (and the stored file).
//   npx tsx --env-file=../../.env script/_smoke-cic-dashboard.mts
import sharp from "sharp";
import { pool } from "../server/db";
import * as pk from "../server/cic-packages";
import * as team from "../server/cic-packages-team";
import { driveStorage } from "../server/drive-storage";

let n = 0; const bad: string[] = [];
const ok = (c: any, l: string) => { n++; if (c) console.log(`  ✓ ${l}`); else { bad.push(l); console.log(`  ✗ ${l}`); } };
const tok = (url: string) => url.split("/").pop()!.split("?")[0];
const mail = (l: string) => `delivered+cicdash-${l}@resend.dev`;
let bookingId = 0;
try {
  const input = { origin: "north", pkg: "base", age: "U12", players: 3, staff: 2, adults: 0, nights: 3, vans: 1, breakfast: true, entryMarquee: false, entryLunch: false, addOns: [], city: "AKL", flights: true };
  const r = await pk.createBooking({ input, clubName: "Probe FC (dashboard smoke)", managerName: "Probe Manager", managerEmail: mail("mgr"), managerPhone: "0210000000", termsAccepted: true, source: "verify-dashboard" });
  ok(r.url?.endsWith("?welcome=1"), `booking made, lands on the confirmation screen (${r.error ?? ""})`);
  const t = tok(r.url!);
  const b0 = await pk.bookingByToken(t); bookingId = b0.id;
  let d: any = await team.getDashboard(t);
  ok(d.status === "held" && d.joinUrl === null && d.parentsUrl === null, "before the deposit: links are locked");
  ok((await team.addSquadPlayer(t, { firstName: "Listed", lastName: "Early", shirtNumber: "7" }) as any).ok, "manager lists a player before the deposit");
  ok((await team.getParentsJoin(b0.parents_token)) === null, "parents' link 404s before the deposit");

  await pool.query(`UPDATE cic_pkg_bookings SET deposit_paid_at=now() WHERE id=$1`, [bookingId]);
  d = await team.getDashboard(t);
  ok(d.status === "booked" && /cic-join\//.test(d.joinUrl) && /cic-parents\//.test(d.parentsUrl), "after the deposit: players' and parents' links exist");
  ok(d.squad.length === 1 && d.squad[0].registered === false && /cic-player\//.test(d.squad[0].link), "the listed player shows as not registered, with their own link");
  ok(("error" in (await team.addSquadPlayer(t, { firstName: "Dup", lastName: "Number", shirtNumber: 7 }) as any)), "a second number 7 is refused");
  ok((await team.addOfficial(t, { name: "Coach Probe", role: "Head coach", phone: "021 000 000" }) as any).ok, "official added");
  ok(("error" in (await team.addOfficial(t, { name: "X", role: "Mascot" }) as any)), "an unknown role is refused");

  // the squad link
  const jt = tok(d.joinUrl);
  const j: any = await pk.getJoin(jt);
  ok(j.listed.length === 1 && j.listed[0].label === "Listed E. (#7)", `join page offers the listed player by first name + initial (${j.listed[0]?.label})`);
  const kid = { dateOfBirth: "2015-06-01", guardianName: "Pat Probe", guardianEmail: mail("guardian"), guardianPhone: "0211111111", medical: "Nut allergy" };
  const reg: any = await pk.registerPlayer(jt, { ...kid, firstName: "Listed", lastName: "Early", claimId: j.listed[0].id });
  ok(/cic-player\//.test(reg.url ?? ""), `family claims the listed place (${reg.error ?? ""})`);
  ok(("error" in (await pk.registerPlayer(jt, { ...kid, firstName: "Listed", lastName: "Early", claimId: j.listed[0].id }) as any)), "the same place cannot be claimed twice");
  const reg2: any = await pk.registerPlayer(jt, { ...kid, firstName: "Walk", lastName: "Up", dateOfBirth: "2013-01-01" });
  ok(/cic-player\//.test(reg2.url ?? ""), "a player not on the list takes a free place");
  ok((await team.addSquadPlayer(t, { firstName: "Third", lastName: "Kid" }) as any).ok, "third place listed");
  // The engine sets the smallest squad it will price, so fill whatever the booking holds.
  const cap = b0.players as number;
  for (let i = 3; i < cap; i++) await team.addSquadPlayer(t, { firstName: `Filler${i}`, lastName: "Kid" });
  ok(new RegExp(`priced for ${cap}`).test((await team.addSquadPlayer(t, { firstName: "Extra", lastName: "Kid" }) as any).error ?? ""), `one more than the ${cap} priced is refused`);
  for (const f of (await team.getDashboard(t) as any).squad.filter((x: any) => x.firstName.startsWith("Filler"))) await team.removeSquadPlayer(t, f.id);

  // the player's own page
  const pt = tok(reg.url);
  let p: any = await team.getPlayerPage(pt);
  ok(p.registered && p.dateOfBirth === "2015-06-01" && p.proof === null, `player page: registered, DOB exact (${p.dateOfBirth}), no proof yet`);
  ok(p.catalogue.some((x: any) => x.category === "video" && x.priceCents === null), "catalogue carries the video package with no price");
  ok(("error" in (await team.uploadProof(pt, { buffer: Buffer.from("not an image") }, "passport") as any)), "a file that is not a photo or PDF is refused");
  const img = await sharp({ create: { width: 3200, height: 2000, channels: 3, background: "#888" } }).jpeg().toBuffer();
  const up: any = await team.uploadProof(pt, { buffer: img }, "passport");
  ok(up.ok, `proof of birth uploaded and stored (${up.error ?? ""})`);
  const doc1 = (await pool.query(`SELECT d.* FROM cic_pkg_player_docs d JOIN cic_pkg_players p ON p.id=d.player_id WHERE p.token=$1 AND d.replaced_at IS NULL`, [pt])).rows[0];
  ok(doc1?.mime === "image/jpeg" && doc1.storage_key, "stored as a re-encoded JPEG under a private key");
  const up2: any = await team.uploadProof(pt, { buffer: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(200, 32)]) }, "birth_certificate");
  ok(up2.ok, "a replacement (PDF birth certificate) is accepted");
  const old = (await pool.query(`SELECT storage_key, purged_at, replaced_at FROM cic_pkg_player_docs WHERE id=$1`, [doc1.id])).rows[0];
  ok(old.replaced_at && old.purged_at && old.storage_key === null, "the copy it replaced was destroyed");
  const vid = p.catalogue.find((x: any) => x.category === "video").id;
  const hoodie = p.catalogue.find((x: any) => x.priceCents !== null).id;
  await team.setInterest(pt, { extraIds: [vid, hoodie, 999999] });
  p = await team.getPlayerPage(pt);
  ok(p.interested.length === 1 && p.interested[0] === vid, "interest saved for the unpriced item only");
  ok(p.proof?.status === "uploaded" && p.proof.label === "Birth certificate", "player page shows the birth certificate as uploaded");
  const un: any = await team.getPlayerPage(d.squad[0].link ? tok(d.squad[0].link) : "");
  ok(un?.registered === true, "the listed player's own link now opens the registered page");

  // dashboard again
  d = await team.getDashboard(t);
  const walk = d.squad.find((x: any) => x.firstName === "Walk");
  ok(d.counts.listed === 3 && d.counts.registered === 2 && d.counts.proof === 1, `dashboard counts: 3 listed, 2 registered, 1 proof (${JSON.stringify(d.counts)})`);
  ok(walk.overAge === true && d.squad.find((x: any) => x.firstName === "Listed").overAge === false, "born 2013 in a U12 squad is flagged; born 2015 is not");
  ok(d.squad.find((x: any) => x.firstName === "Listed").medical === "Nut allergy", "manager sees medical notes");
  ok((await team.updateSquadPlayer(t, walk.id, { shirtNumber: 9, firstName: "Renamed" }) as any).ok, "number set on a registered player");
  d = await team.getDashboard(t);
  ok(d.squad.find((x: any) => x.id === walk.id).firstName === "Walk" && d.squad.find((x: any) => x.id === walk.id).shirtNumber === 9, "…and the manager cannot rename a registered player");
  const third = d.squad.find((x: any) => x.firstName === "Third");
  ok((await team.removeSquadPlayer(t, third.id) as any).ok && (await team.removeSquadPlayer(t, walk.id) as any).ok, "an unregistered player is deleted, a registered one withdrawn");
  d = await team.getDashboard(t);
  ok(d.squad.length === 1 && (await team.getPlayerPage(tok(reg2.url))) === null, "withdrawn player is off the squad and their link is dead");

  // parents
  const pj: any = await team.getParentsJoin(tok(d.parentsUrl));
  ok(pj && pj.local === false && pj.cities.length > 0 && pj.quote.totalCents > 0, `parents page opens with a default price (${pj?.quote?.totalCents})`);
  const q1: any = await team.quoteParents(tok(d.parentsUrl), { choices: { adults: 2, stay: true, nights: 3, breakfast: true, addOns: ["antarctic", "stadium"], city: "AKL" } });
  const sum = q1.lines.reduce((s: number, l: any) => s + l.amountCents, 0);
  ok(q1.totalCents === q1.perAdultCents * 2 && sum === q1.totalCents, `2 adults: lines add up to the engine's price (${sum} = ${q1.totalCents})`);
  ok(q1.onRequest.includes("Stadium tour") && q1.fare?.cheapestCents > 0, "an unpriced experience is 'on request'; the flight fare is shown, not charged");
  const engine = (await import("../shared/cic-packages-core")).quote({ origin: "north", pkg: "base", age: "U12", players: 1, staff: 0, adults: 1, nights: 3, vans: 0, breakfast: true, entryMarquee: false, entryLunch: false, addOns: ["antarctic", "stadium"], flights: false } as any, await pk.tripPrices());
  ok(Math.round(engine.perAdult * 100) === q1.perAdultCents, "per adult = the shared engine's perAdult, to the cent");
  const q0: any = await team.quoteParents(tok(d.parentsUrl), { choices: { adults: 1, stay: false } });
  ok(q0.totalCents === 0 && q0.lines.length === 0, "coming to watch with nothing booked = $0");
  const pr: any = await team.registerParent(tok(d.parentsUrl), { name: "Pat Probe", email: mail("parent"), phone: "0212222222", playerName: "Listed Early", choices: q1.choices });
  ok(/cic-parent\//.test(pr.url ?? ""), `parent party added (${pr.error ?? ""})`);
  const pa: any = await team.getParent(tok(pr.url));
  ok(pa.totalCents === q1.totalCents && pa.depositCents === Math.round(q1.totalCents / 10) && pa.owingCents === pa.totalCents, "parent page: total frozen, 10% deposit offered");
  ok(pa.extras.every((x: any) => !["meal", "experience"].includes(x.category)), "parents are not offered child-priced meals or attractions");
  d = await team.getDashboard(t);
  ok(d.parents.length === 1 && d.parents[0].adults === 2 && d.outstandingCents === d.invoiceCents - 0 - (d.paidTowardCents), "manager sees the family; team balance untouched");

  // staff
  const more: any = await team.adminMore(pk.CIC_ORG_ID, bookingId);
  const row = more.squad.find((x: any) => x.first_name === "Listed");
  ok(more.squad.length === 2 && row.doc_status === "uploaded" && more.officials.length === 1 && more.parents.length === 1, "staff detail: squad (incl. withdrawn), proof, officials, parents");
  const user = (await pool.query(`SELECT id FROM users ORDER BY id LIMIT 1`)).rows[0].id;
  const url = await team.adminDocUrl(pk.CIC_ORG_ID, row.doc_id, user);
  const got = url ? await fetch(url) : null;
  ok(got?.ok && (await got.arrayBuffer()).byteLength > 100, "staff link opens the stored file");
  ok((await pool.query(`SELECT count(*)::int n FROM cic_pkg_doc_views WHERE doc_id=$1`, [row.doc_id])).rows[0].n === 1, "the open was recorded");
  ok((await team.adminDocUrl(999, row.doc_id, user)) === null, "another workspace's org cannot open it");
  ok(("error" in (await team.adminReviewDoc(pk.CIC_ORG_ID, row.doc_id, user, { status: "rejected" }) as any)), "asking again needs a reason");
  ok((await team.adminReviewDoc(pk.CIC_ORG_ID, row.doc_id, user, { status: "verified" }) as any).ok, "proof accepted");
  ok(/already been checked/.test((await team.uploadProof(pt, { buffer: img }, "passport") as any).error ?? ""), "an accepted proof cannot be replaced by the family");
  ok((await team.adminInterest(pk.CIC_ORG_ID)).find((x: any) => x.id === vid)?.n === 1, "staff see one family asked about the video package");
  ok((await pk.adminExtrasOrders(pk.CIC_ORG_ID)).length >= 0 && (await pk.adminList(pk.CIC_ORG_ID)).some((x: any) => x.id === bookingId), "staff list and extras orders still load");
} catch (e: any) {
  ok(false, `threw: ${e.stack || e.message}`);
} finally {
  if (bookingId) {
    const keys = (await pool.query(`SELECT d.storage_key FROM cic_pkg_player_docs d JOIN cic_pkg_players p ON p.id=d.player_id WHERE p.booking_id=$1 AND d.storage_key IS NOT NULL`, [bookingId])).rows;
    for (const k of keys) await driveStorage().remove(k.storage_key).catch(() => {});
    for (const s of [
      `DELETE FROM cic_pkg_interest WHERE player_id IN (SELECT id FROM cic_pkg_players WHERE booking_id=$1)`,
      `DELETE FROM cic_pkg_doc_views WHERE doc_id IN (SELECT d.id FROM cic_pkg_player_docs d JOIN cic_pkg_players p ON p.id=d.player_id WHERE p.booking_id=$1)`,
      `DELETE FROM cic_pkg_player_docs WHERE player_id IN (SELECT id FROM cic_pkg_players WHERE booking_id=$1)`,
      `DELETE FROM cic_pkg_payments WHERE booking_id=$1`, `DELETE FROM cic_pkg_parents WHERE booking_id=$1`,
      `DELETE FROM cic_pkg_officials WHERE booking_id=$1`, `DELETE FROM cic_pkg_players WHERE booking_id=$1`, `DELETE FROM cic_pkg_bookings WHERE id=$1`,
    ]) await pool.query(s, [bookingId]);
    const left = (await pool.query(`SELECT count(*)::int n FROM cic_pkg_bookings WHERE source='verify-dashboard'`)).rows[0].n;
    ok(left === 0, "probe rows and the stored file deleted");
  }
  console.log(bad.length ? `\n${bad.length} FAILED of ${n}` : `\n${n} passed`);
  await pool.end();
  process.exit(bad.length ? 1 : 0);
}
