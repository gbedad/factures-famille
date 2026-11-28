import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase, configured, lectureAuto } from "./supabase.js";
import { RYTHMES, PAIEMENTS, CANAUX, todayISO, addMonths, daysUntil, fmt, money } from "./dates.js";

const I = (d) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const TABS = [
  ["payer", "À payer", I(<><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></>)],
  ["comptes", "Comptes", I(<><path d="M3 10l9-6 9 6" /><path d="M5 10v10h14V10" /><path d="M10 20v-5h4v5" /></>)],
  ["archive", "Archive", I(<><rect x="3" y="4" width="18" height="5" rx="1" /><path d="M5 9v11h14V9M10 13h4" /></>)],
  ["famille", "Famille", I(<><circle cx="9" cy="8" r="3" /><path d="M3 20c0-3 3-5 6-5s6 2 6 5" /><circle cx="17" cy="9" r="2.5" /><path d="M16 15c3 0 5 2 5 5" /></>)],
];

// ---------------------------------------------------------------- root
export default function App() {
  const [session, setSession] = useState(undefined);

  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!configured) {
    return (
      <div className="wrap login">
        <h1>Factures en famille</h1>
        <div className="msg err">L'application n'est pas encore reliée à sa base de données.</div>
      </div>
    );
  }
  if (session === undefined) return <div className="wrap"><div className="status">Chargement…</div></div>;
  if (!session) return <Login />;
  return <Main session={session} />;
}

// ---------------------------------------------------------------- login
function Login() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState(null);

  async function send(e) {
    e.preventDefault();
    setState({ busy: true });
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: { emailRedirectTo: window.location.origin },
    });
    setState(error ? { err: "L'envoi n'a pas marché : " + error.message } : { ok: true });
  }

  return (
    <div className="wrap login">
      <h1>Factures en famille</h1>
      <p className="sub">Entrez votre adresse email. Vous recevrez un lien pour vous connecter, sans mot de passe.</p>
      {state?.ok ? (
        <div className="msg">Lien envoyé à {email}. Ouvrez-le sur cet appareil pour vous connecter.</div>
      ) : (
        <form className="panel" onSubmit={send}>
          <label>Adresse email
            <input id="login-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button className="btn primary" type="submit" disabled={state?.busy}>Recevoir le lien de connexion</button>
          {state?.err && <div className="msg err">{state.err}</div>}
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- data hook
function useData(enabled) {
  const [data, setData] = useState({ appartements: [], comptes: [], factures: [], membres: [], loaded: false, error: null });

  const load = useCallback(async () => {
    const [a, c, f, m] = await Promise.all([
      supabase.from("appartements").select("*").order("ordre").order("nom"),
      supabase.from("comptes").select("*").order("nom"),
      supabase.from("factures").select("*"),
      supabase.from("membres").select("*").order("cree_le"),
    ]);
    const error = a.error || c.error || f.error || m.error;
    setData({ appartements: a.data || [], comptes: c.data || [], factures: f.data || [], membres: m.data || [], loaded: true, error: error ? error.message : null });
  }, []);

  useEffect(() => {
    if (!enabled) return;
    load();
    const ch = supabase.channel("changements")
      .on("postgres_changes", { event: "*", schema: "public", table: "factures" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "comptes" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "appartements" }, load)
      .subscribe();
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => { supabase.removeChannel(ch); window.removeEventListener("focus", onFocus); };
  }, [enabled, load]);

  return [data, load];
}

// ---------------------------------------------------------------- main
function Main({ session }) {
  const [moi, setMoi] = useState(undefined);
  useEffect(() => {
    supabase.from("membres").select("*").eq("user_id", session.user.id).maybeSingle()
      .then(({ data }) => setMoi(data || null));
  }, [session.user.id]);

  const [data, reload] = useData(Boolean(moi));
  const [appart, setAppart] = useState(() => { try { return localStorage.getItem("appart") || "tous"; } catch { return "tous"; } });
  const [tab, setTab] = useState("payer");
  const [editFacture, setEditFacture] = useState(null); // null | {} | facture
  const [status, setStatusText] = useState("");
  const timer = useRef();
  const flash = (t) => { setStatusText(t); clearTimeout(timer.current); timer.current = setTimeout(() => setStatusText(""), 5000); };

  useEffect(() => { try { localStorage.setItem("appart", appart); } catch {} }, [appart]);

  if (moi === undefined) return <div className="wrap"><div className="status">Chargement…</div></div>;
  if (moi === null) {
    return (
      <div className="wrap login">
        <h1>Factures en famille</h1>
        <div className="msg err">L'adresse {session.user.email} n'a pas encore accès. Demandez à l'administrateur de la famille de vous ajouter, puis reconnectez-vous.</div>
        <button className="btn" onClick={() => supabase.auth.signOut()}>Se déconnecter</button>
      </div>
    );
  }

  const compteById = Object.fromEntries(data.comptes.map((c) => [c.id, c]));
  const appartById = Object.fromEntries(data.appartements.map((a) => [a.id, a]));
  const inScope = (c) => c && (appart === "tous" || c.appartement_id === appart);
  const comptes = data.comptes.filter(inScope);
  const factures = data.factures.filter((f) => inScope(compteById[f.compte_id]));
  const showAppart = appart === "tous" && data.appartements.length > 1;
  const ctx = { compteById, appartById, showAppart, flash, reload, moi, data };

  return (
    <div className="wrap">
      <div className="top">
        <div>
          <h1>Factures en famille</h1>
          <div className="sub">{new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</div>
        </div>
        <button className="btn primary add-top" type="button" disabled={!comptes.length} onClick={() => setEditFacture({})}>+ Ajouter une facture</button>
      </div>
      {!editFacture && comptes.length > 0 && (
        <button className="fab" type="button" aria-label="Ajouter une facture" onClick={() => setEditFacture({})}>+</button>
      )}

      {data.appartements.length > 1 && (
        <div className="apparts" role="group" aria-label="Appartement">
          <button className="chip" aria-pressed={appart === "tous"} onClick={() => setAppart("tous")}>Tous</button>
          {data.appartements.map((a) => (
            <button key={a.id} className="chip" aria-pressed={appart === a.id} onClick={() => setAppart(a.id)}>{a.nom}</button>
          ))}
        </div>
      )}

      <Stats factures={factures} comptes={comptes} />

      {editFacture && (
        <FactureForm facture={editFacture} comptes={comptes} ctx={ctx} onClose={() => setEditFacture(null)} />
      )}

      <nav className="tabs" role="tablist" aria-label="Sections">
        {TABS.map(([k, l, icon]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); window.scrollTo({ top: 0 }); }}>
            <span className="tab-icon" aria-hidden="true">{icon}</span><span>{l}</span>
          </button>
        ))}
      </nav>

      {data.error && <div className="msg err">Impossible de charger les données : {data.error}</div>}
      {!data.loaded ? <div className="status">Chargement…</div> : (
        <>
          {tab === "payer" && <APayer factures={factures} comptes={comptes} ctx={ctx} onEdit={setEditFacture} />}
          {tab === "comptes" && <Comptes comptes={comptes} ctx={ctx} appart={appart} />}
          {tab === "archive" && <Archive factures={factures} ctx={ctx} onEdit={setEditFacture} />}
          {tab === "famille" && <Famille ctx={ctx} />}
        </>
      )}

      <div className="top">
        <div className="status">{status}</div>
        <button className="btn link" onClick={() => supabase.auth.signOut()}>Se déconnecter ({session.user.email})</button>
      </div>
    </div>
  );
}

// Budget mensuel moyen : chaque compte ramené à un mois selon son rythme.
// Montant habituel du compte, sinon montant de sa dernière facture.
function budgetMensuel(comptes, factures) {
  let total = 0, manquants = 0;
  for (const c of comptes) {
    let m = Number(c.montant_habituel) || 0;
    if (!m) {
      const last = factures.filter((f) => f.compte_id === c.id && Number(f.montant))
        .sort((a, b) => (b.echeance || b.cree_le || "").localeCompare(a.echeance || a.cree_le || ""))[0];
      m = last ? Number(last.montant) : 0;
    }
    if (m) total += m / (RYTHMES[c.rythme] || 1);
    else manquants++;
  }
  return { total, manquants };
}

function Stats({ factures, comptes }) {
  const budget = budgetMensuel(comptes, factures);
  const unpaid = factures.filter((f) => f.statut !== "payee");
  const late = unpaid.filter((f) => f.echeance && daysUntil(f.echeance) < 0);
  return (
    <div className="stats">
      <div className="stat"><span>À payer</span><b className="num">{unpaid.length}</b></div>
      <div className="stat late"><span>En retard</span><b className="num">{late.length}</b></div>
      <div className="stat"><span>Total dû</span><b className="num">{money(unpaid.reduce((s, f) => s + (Number(f.montant) || 0), 0))}</b></div>
      <div className="stat" title={budget.manquants ? budget.manquants + " compte(s) sans montant connu" : "Moyenne par mois, tous comptes ramenés au mois"}>
        <span>Par mois</span><b className="num">≈ {Math.round(budget.total).toLocaleString("fr-FR")} ₪</b>
        {budget.manquants > 0 && <small>{budget.manquants} sans montant</small>}
      </div>
    </div>
  );
}

function DuePill({ f }) {
  if (!f.echeance) return <span className="pill grey">sans date</span>;
  const n = daysUntil(f.echeance);
  if (n < 0) return <span className="pill late">en retard de {-n} j</span>;
  if (n === 0) return <span className="pill late">aujourd'hui</span>;
  if (n <= 7) return <span className="pill soon">dans {n} j</span>;
  return <span className="pill ok">dans {n} j</span>;
}

function FileButton({ f }) {
  if (!f.fichier_path) return null;
  async function open() {
    const w = window.open("", "_blank");
    const { data, error } = await supabase.storage.from("factures").createSignedUrl(f.fichier_path, 300);
    if (error) { if (w) w.close(); alert("Fichier introuvable."); return; }
    if (w) w.location = data.signedUrl; else window.location = data.signedUrl;
  }
  return <button className="btn small" type="button" onClick={open}>Voir la facture</button>;
}

function ConfirmDelete({ onConfirm, label = "Supprimer" }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button className="btn small danger" type="button" onClick={() => setAsk(true)}>{label}</button>;
  return (
    <>
      <button className="btn small danger" type="button" onClick={() => { setAsk(false); onConfirm(); }}>Confirmer la suppression</button>
      <button className="btn small" type="button" onClick={() => setAsk(false)}>Annuler</button>
    </>
  );
}

function Meta({ children }) { return <div className="meta">{React.Children.toArray(children).filter(Boolean)}</div>; }

// ---------------------------------------------------------------- à payer
function APayer({ factures, comptes, ctx, onEdit }) {
  const { compteById, appartById, showAppart, flash, reload, moi } = ctx;
  const unpaid = factures.filter((f) => f.statut !== "payee").sort((a, b) => (a.echeance || "9999").localeCompare(b.echeance || "9999"));

  async function markPaid(f) {
    const { error } = await supabase.from("factures").update({ statut: "payee", paye_le: todayISO(), paye_par: moi.user_id }).eq("id", f.id);
    flash(error ? "Mise à jour impossible : " + error.message : "Marquée comme payée.");
    reload();
  }
  const expected = comptes.map((c) => {
    const fs = factures.filter((f) => f.compte_id === c.id);
    if (fs.some((f) => f.statut !== "payee")) return null;
    const ref = fs.map((f) => f.echeance || f.paye_le).filter(Boolean).sort().pop();
    return { c, next: ref && RYTHMES[c.rythme] ? addMonths(ref, RYTHMES[c.rythme]) : null };
  }).filter(Boolean).sort((a, b) => (a.next || "9999").localeCompare(b.next || "9999"));

  return (
    <>
      <section>
        <h2>Factures à payer</h2>
        <div className="list">
          {!unpaid.length && <div className="empty">Rien à payer pour l'instant. Ajoutez une facture dès qu'elle arrive.</div>}
          {unpaid.map((f) => {
            const c = compteById[f.compte_id] || {};
            const n = f.echeance ? daysUntil(f.echeance) : 99;
            return (
              <div key={f.id} className={"row" + (n < 0 ? " late" : n <= 7 ? " soon" : "")}>
                <div>
                  <div className="name">{c.nom}<DuePill f={f} /></div>
                  <Meta>
                    <span>Avant le {fmt(f.echeance)}</span>
                    {showAppart && <span>{appartById[c.appartement_id]?.nom}</span>}
                    {c.fournisseur && <span>{c.fournisseur}</span>}
                    {f.periode && <span>{f.periode}</span>}
                    {c.paiement && c.paiement !== "Paiement manuel" && <span>{c.paiement}</span>}
                  </Meta>
                </div>
                <div className="amount num">{money(f.montant)}</div>
                <div className="actions">
                  <button className="btn small primary" type="button" onClick={() => markPaid(f)}>Marquer payée</button>
                  <FileButton f={f} />
                  <button className="btn small" type="button" onClick={() => onEdit(f)}>Modifier</button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <section>
        <h2>Prochaines factures attendues</h2>
        <div className="hint">Estimé à partir de la dernière facture et du rythme de chaque compte.</div>
        <div className="list">
          {!expected.length && <div className="empty">Tous les comptes ont une facture en cours.</div>}
          {expected.map(({ c, next }) => (
            <div key={c.id} className="row">
              <div>
                <div className="name">{c.nom}{!next ? <span className="pill grey">pas encore d'historique</span>
                  : daysUntil(next) < -7 ? <span className="pill late">pas encore reçue, à vérifier</span>
                  : <span className="pill">attendue vers le {fmt(next)}</span>}</div>
                <Meta>
                  {showAppart && <span>{appartById[c.appartement_id]?.nom}</span>}
                  {c.fournisseur && <span>{c.fournisseur}</span>}
                  <span>{c.rythme}</span>
                  {c.canal && <span>arrive par {c.canal}</span>}
                </Meta>
              </div>
              <div className="amount num sub">{c.montant_habituel ? "≈ " + money(c.montant_habituel) : ""}</div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------- facture form
function FactureForm({ facture, comptes, ctx, onClose }) {
  const { appartById, showAppart, flash, reload } = ctx;
  const isEdit = Boolean(facture.id);
  const [v, setV] = useState({
    compte_id: facture.compte_id || comptes[0]?.id || "",
    montant: facture.montant ?? "",
    echeance: facture.echeance || "",
    periode: facture.periode || "",
    note: facture.note || "",
    payee: facture.statut === "payee",
    paye_le: facture.paye_le || todayISO(),
  });
  const [texte, setTexte] = useState("");
  const [file, setFile] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef();
  useEffect(() => {
    ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    document.body.classList.add("sheet-open");
    return () => document.body.classList.remove("sheet-open");
  }, []);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  async function lire() {
    if (!texte.trim() && !file) { setMsg({ err: true, t: "Collez le texte du message ou choisissez un fichier." }); return; }
    setBusy(true); setMsg({ t: "Lecture en cours…" });
    try {
      let fichier = null;
      if (file && file.size < 8 * 1024 * 1024) {
        const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(file); });
        fichier = { type: file.type, data: b64 };
      }
      const { data, error } = await supabase.functions.invoke("lire-facture", {
        body: { texte, fichier, comptes: comptes.map((c) => ({ id: c.id, nom: c.nom, fournisseur: c.fournisseur, num_client: c.num_client })), aujourdhui: todayISO() },
      });
      if (error) throw error;
      const r = data || {};
      const next = { ...v };
      if (r.compte_id && comptes.some((c) => c.id === r.compte_id)) next.compte_id = r.compte_id;
      if (typeof r.montant === "number") next.montant = r.montant;
      if (typeof r.echeance === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.echeance)) next.echeance = r.echeance;
      if (typeof r.periode === "string") next.periode = r.periode;
      if (typeof r.note === "string" && !next.note) next.note = r.note;
      setV(next);
      setMsg({ t: "Champs remplis. Vérifiez-les avant d'enregistrer." });
    } catch {
      setMsg({ err: true, t: "La lecture n'a pas fonctionné. Remplissez les champs à la main." });
    } finally { setBusy(false); }
  }

  async function del() {
    setBusy(true);
    if (facture.fichier_path) await supabase.storage.from("factures").remove([facture.fichier_path]);
    const { error } = await supabase.from("factures").delete().eq("id", facture.id);
    setBusy(false);
    if (error) { setMsg({ err: true, t: "Suppression impossible : " + error.message }); return; }
    flash("Facture supprimée."); reload(); onClose();
  }

  async function save() {
    if (!v.compte_id) return;
    setBusy(true);
    try {
      const row = {
        compte_id: v.compte_id,
        montant: v.montant === "" ? null : Number(v.montant),
        echeance: v.echeance || null,
        periode: v.periode.trim() || null,
        note: v.note.trim() || null,
        statut: v.payee ? "payee" : "a_payer",
        paye_le: v.payee ? v.paye_le || todayISO() : null,
      };
      if (file) {
        setMsg({ t: "Envoi du fichier…" });
        const compte = comptes.find((c) => c.id === v.compte_id);
        const clean = file.name.normalize("NFD").replace(/[^\w.\-]+/g, "_").slice(-80);
        const path = `${compte.appartement_id}/${compte.id}/${Date.now()}-${clean}`;
        const up = await supabase.storage.from("factures").upload(path, file, { contentType: file.type });
        if (up.error) throw up.error;
        if (facture.fichier_path) await supabase.storage.from("factures").remove([facture.fichier_path]);
        Object.assign(row, { fichier_path: path, fichier_nom: file.name, fichier_type: file.type, copie_ordi: null });
      }
      const q = isEdit ? supabase.from("factures").update(row).eq("id", facture.id) : supabase.from("factures").insert({ ...row, source: "appli" });
      const { error } = await q;
      if (error) throw error;
      flash("Facture enregistrée.");
      reload();
      onClose();
    } catch (e) {
      setMsg({ err: true, t: "Enregistrement impossible : " + (e.message || e) });
    } finally { setBusy(false); }
  }

  return (
    <div className="panel sheet" ref={ref} role="dialog" aria-label={isEdit ? "Modifier la facture" : "Nouvelle facture"}>
      <div className="sheet-head">
        <h2>{isEdit ? "Modifier la facture" : "Nouvelle facture"}</h2>
        <button className="btn small" type="button" onClick={onClose}>Fermer</button>
      </div>
      {lectureAuto && (
        <>
          <div className="hint">Collez le texte d'un SMS ou ajoutez le PDF ou la capture, puis « Lire automatiquement ». Vérifiez avant d'enregistrer.</div>
          <label>Texte du SMS ou du mail (facultatif)
            <textarea id="f-texte" value={texte} onChange={(e) => setTexte(e.target.value)} placeholder="Collez ici le message reçu de Bezeq, de la mairie…" />
          </label>
        </>
      )}
      <label>Fichier de la facture (PDF ou capture d'écran)
        <input id="f-fichier" type="file" accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files[0] || null)} />
      </label>
      {lectureAuto && <div><button className="btn small" type="button" disabled={busy} onClick={lire}>Lire automatiquement</button></div>}
      {msg && <div className={"msg" + (msg.err ? " err" : "")}>{msg.t}</div>}
      <div className="grid2">
        <label>Compte
          <select id="f-compte" value={v.compte_id} onChange={set("compte_id")}>
            {comptes.map((c) => <option key={c.id} value={c.id}>{c.nom}{showAppart ? " · " + (appartById[c.appartement_id]?.nom || "") : ""}</option>)}
          </select>
        </label>
        <label>Montant (₪)<input id="f-montant" type="number" step="0.01" inputMode="decimal" value={v.montant} onChange={set("montant")} /></label>
        <label>Date limite de paiement<input id="f-echeance" type="date" value={v.echeance} onChange={set("echeance")} /></label>
        <label>Période (facultatif)<input id="f-periode" value={v.periode} onChange={set("periode")} placeholder="ex. nov.–déc. 2026" /></label>
      </div>
      <label className="check"><input id="f-payee" type="checkbox" checked={v.payee} onChange={set("payee")} /> Déjà payée</label>
      {v.payee && <label>Payée le<input id="f-paye-le" type="date" value={v.paye_le} onChange={set("paye_le")} /></label>}
      <label>Note (facultatif)<input id="f-note" value={v.note} onChange={set("note")} placeholder="ex. n° de facture" /></label>
      <div className="sheet-actions">
        <button className="btn primary" type="button" disabled={busy} onClick={save}>Enregistrer</button>
        <button className="btn" type="button" onClick={onClose}>Annuler</button>
        {isEdit && <span className="spacer" />}
        {isEdit && <ConfirmDelete onConfirm={del} />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- comptes
const emptyCompte = { nom: "", fournisseur: "", num_client: "", rythme: "Bimestriel", paiement: "Paiement manuel", canal: "SMS", montant_habituel: "", note: "" };

function Comptes({ comptes, ctx, appart }) {
  const { appartById, showAppart, flash, reload, data } = ctx;
  const [edit, setEdit] = useState(null);

  async function save(v) {
    const row = { ...v, montant_habituel: v.montant_habituel === "" || v.montant_habituel == null ? null : Number(v.montant_habituel) };
    for (const k of ["fournisseur", "num_client", "note"]) row[k] = (row[k] || "").trim() || null;
    delete row.id; delete row.cree_le;
    const { error } = v.id ? await supabase.from("comptes").update(row).eq("id", v.id) : await supabase.from("comptes").insert(row);
    flash(error ? "Enregistrement impossible : " + error.message : "Compte enregistré.");
    if (!error) setEdit(null);
    reload();
  }
  async function del(c) {
    if (data.factures.some((f) => f.compte_id === c.id)) { flash("Ce compte a des factures. Supprimez-les d'abord ou gardez le compte."); return; }
    const { error } = await supabase.from("comptes").delete().eq("id", c.id);
    flash(error ? "Suppression impossible : " + error.message : "Compte supprimé.");
    reload();
  }

  const defaultAppart = appart !== "tous" ? appart : data.appartements[0]?.id;
  return (
    <section>
      <div className="top">
        <h2>Comptes suivis</h2>
        <button className="btn small" type="button" disabled={!data.appartements.length} onClick={() => setEdit({ ...emptyCompte, appartement_id: defaultAppart })}>+ Ajouter un compte</button>
      </div>
      {!data.appartements.length && <div className="empty">Ajoutez d'abord un appartement dans l'onglet Famille.</div>}
      {edit && <CompteForm value={edit} apparts={data.appartements} onSave={save} onCancel={() => setEdit(null)} />}
      <div className="list">
        {data.appartements.length > 0 && !comptes.length && <div className="empty">Aucun compte pour cet appartement.</div>}
        {comptes.map((c) => (
          <div key={c.id} className="row">
            <div>
              <div className="name">{c.nom}</div>
              <Meta>
                {showAppart && <span>{appartById[c.appartement_id]?.nom}</span>}
                {c.fournisseur && <span>{c.fournisseur}</span>}
                {c.num_client && <span className="num">n° {c.num_client}</span>}
                <span>{c.rythme}</span>
                <span>{c.paiement}</span>
                {c.canal && <span>arrive par {c.canal}</span>}
              </Meta>
              {c.note && <div className="meta">{c.note}</div>}
            </div>
            <div className="amount num sub">{c.montant_habituel ? "≈ " + money(c.montant_habituel) : ""}</div>
            <div className="actions">
              <button className="btn small" type="button" onClick={() => setEdit({ ...c, montant_habituel: c.montant_habituel ?? "" })}>Modifier</button>
              <ConfirmDelete onConfirm={() => del(c)} />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function CompteForm({ value, apparts, onSave, onCancel }) {
  const [v, setV] = useState(value);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  return (
    <div className="panel">
      <div className="grid2">
        <label>Compte<input id="c-nom" value={v.nom} onChange={set("nom")} placeholder="ex. Électricité" autoFocus /></label>
        <label>Appartement
          <select id="c-appart" value={v.appartement_id} onChange={set("appartement_id")}>
            {apparts.map((a) => <option key={a.id} value={a.id}>{a.nom}</option>)}
          </select>
        </label>
        <label>Fournisseur<input id="c-four" value={v.fournisseur || ""} onChange={set("fournisseur")} placeholder="ex. Hevrat Hashmal" /></label>
        <label>N° client / contrat<input id="c-num" value={v.num_client || ""} onChange={set("num_client")} /></label>
        <label>Rythme<select id="c-rythme" value={v.rythme} onChange={set("rythme")}>{Object.keys(RYTHMES).map((k) => <option key={k}>{k}</option>)}</select></label>
        <label>Paiement<select id="c-paiement" value={v.paiement} onChange={set("paiement")}>{PAIEMENTS.map((k) => <option key={k}>{k}</option>)}</select></label>
        <label>Arrive par<select id="c-canal" value={v.canal || "SMS"} onChange={set("canal")}>{CANAUX.map((k) => <option key={k}>{k}</option>)}</select></label>
        <label>Montant habituel (₪)<input id="c-montant" type="number" step="0.01" value={v.montant_habituel} onChange={set("montant_habituel")} /></label>
      </div>
      <label>Note<input id="c-note" value={v.note || ""} onChange={set("note")} /></label>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="btn primary" type="button" disabled={!v.nom.trim()} onClick={() => onSave({ ...v, nom: v.nom.trim() })}>Enregistrer le compte</button>
        <button className="btn" type="button" onClick={onCancel}>Annuler</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- archive
function Archive({ factures, ctx, onEdit }) {
  const { compteById, appartById, showAppart, data } = ctx;
  const nameOf = (id) => data.membres.find((m) => m.user_id === id)?.nom;
  const all = [...factures].sort((a, b) => (b.echeance || b.paye_le || "").localeCompare(a.echeance || a.paye_le || ""));
  let year = null;
  const parMois = {};
  for (const f of factures) {
    if (f.statut !== "payee") continue;
    const k = (f.paye_le || f.echeance || "").slice(0, 7);
    if (k) parMois[k] = (parMois[k] || 0) + (Number(f.montant) || 0);
  }
  const mois = Object.keys(parMois).sort().reverse().slice(0, 12);
  const max = Math.max(1, ...mois.map((k) => parMois[k]));
  const nomMois = (k) => new Date(+k.slice(0, 4), +k.slice(5) - 1, 1).toLocaleDateString("fr-FR", { month: "short", year: "numeric" });
  return (
    <section>
      <h2>Payé par mois</h2>
      {!mois.length && <div className="empty">Les totaux apparaîtront ici dès qu'une facture sera marquée payée.</div>}
      {mois.length > 0 && (
        <div className="panel months">
          {mois.map((k) => (
            <div className="month" key={k}>
              <span className="month-name">{nomMois(k)}</span>
              <span className="month-bar"><i style={{ width: (parMois[k] / max) * 100 + "%" }} /></span>
              <b className="num">{money(parMois[k])}</b>
            </div>
          ))}
          <div className="hint">Selon la date de paiement. 12 derniers mois au plus.</div>
        </div>
      )}
      <h2 style={{ marginTop: 8 }}>Toutes les factures</h2>
      <div className="list">
        {!all.length && <div className="empty">Les factures enregistrées apparaîtront ici, classées par année.</div>}
        {all.map((f) => {
          const y = (f.echeance || f.paye_le || "").slice(0, 4) || "Sans date";
          const header = y !== year ? <div className="year" key={"y" + y}>{(year = y)}</div> : null;
          const c = compteById[f.compte_id] || {};
          return (
            <React.Fragment key={f.id}>
              {header}
              <div className="row">
                <div>
                  <div className="name">{c.nom}{f.statut === "payee"
                    ? <span className="pill ok">payée{f.paye_le ? " le " + fmt(f.paye_le) : ""}{nameOf(f.paye_par) ? " par " + nameOf(f.paye_par) : ""}</span>
                    : <DuePill f={f} />}</div>
                  <Meta>
                    {showAppart && <span>{appartById[c.appartement_id]?.nom}</span>}
                    {f.echeance && <span>échéance {fmt(f.echeance)}</span>}
                    {f.periode && <span>{f.periode}</span>}
                    {f.note && <span>{f.note}</span>}
                  </Meta>
                </div>
                <div className="amount num">{money(f.montant)}</div>
                <div className="actions">
                  {f.fichier_path ? <FileButton f={f} /> : <span className="hint">pas de fichier</span>}
                  <button className="btn small" type="button" onClick={() => onEdit(f)}>Modifier</button>
                </div>
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- famille
function Famille({ ctx }) {
  const { moi, data, flash, reload } = ctx;
  const isAdmin = moi.role === "admin";
  const [autorises, setAutorises] = useState([]);
  const [email, setEmail] = useState("");
  const [nom, setNom] = useState("");
  const [appNom, setAppNom] = useState("");
  const [renaming, setRenaming] = useState(null);

  const loadAut = useCallback(async () => {
    if (!isAdmin) return;
    const { data } = await supabase.from("membres_autorises").select("*").order("ajoute_le");
    setAutorises(data || []);
  }, [isAdmin]);
  useEffect(() => { loadAut(); }, [loadAut]);

  async function invite(e) {
    e.preventDefault();
    const { error } = await supabase.from("membres_autorises").insert({ email: email.trim().toLowerCase(), nom: nom.trim() || null });
    flash(error ? "Ajout impossible : " + error.message : "Ajouté. Cette personne peut maintenant se connecter avec son adresse.");
    if (!error) { setEmail(""); setNom(""); }
    loadAut(); reload();
  }
  async function revoke(a) {
    await supabase.from("membres").delete().eq("email", a.email);
    const { error } = await supabase.from("membres_autorises").delete().eq("email", a.email);
    flash(error ? "Retrait impossible : " + error.message : "Accès retiré.");
    loadAut(); reload();
  }
  async function addAppart(e) {
    e.preventDefault();
    const { error } = await supabase.from("appartements").insert({ nom: appNom.trim(), ordre: data.appartements.length });
    flash(error ? "Ajout impossible : " + error.message : "Appartement ajouté.");
    if (!error) setAppNom("");
    reload();
  }
  async function rename(a, n) {
    const { error } = await supabase.from("appartements").update({ nom: n.trim() }).eq("id", a.id);
    flash(error ? "Modification impossible : " + error.message : "Appartement renommé.");
    setRenaming(null); reload();
  }

  return (
    <>
      <section>
        <h2>Appartements</h2>
        <div className="list">
          {data.appartements.map((a) => (
            <div key={a.id} className="row">
              {renaming === a.id ? (
                <form style={{ display: "flex", gap: 8, gridColumn: "1 / -1" }} onSubmit={(e) => { e.preventDefault(); rename(a, e.target.elements.n.value); }}>
                  <input name="n" defaultValue={a.nom} autoFocus />
                  <button className="btn small primary" type="submit">OK</button>
                  <button className="btn small" type="button" onClick={() => setRenaming(null)}>Annuler</button>
                </form>
              ) : (
                <>
                  <div><div className="name">{a.nom}</div><div className="meta">{((n) => n + (n > 1 ? " comptes" : " compte"))(data.comptes.filter((c) => c.appartement_id === a.id).length)}</div></div>
                  <button className="btn small" type="button" onClick={() => setRenaming(a.id)}>Renommer</button>
                </>
              )}
            </div>
          ))}
        </div>
        <form className="panel" onSubmit={addAppart} style={{ gridTemplateColumns: "minmax(0,1fr) auto", alignItems: "end" }}>
          <label>Nouvel appartement<input id="a-nom" value={appNom} onChange={(e) => setAppNom(e.target.value)} placeholder="ex. Appartement Tel Aviv" /></label>
          <button className="btn" type="submit" disabled={!appNom.trim()}>Ajouter</button>
        </form>
      </section>

      <section>
        <h2>Membres</h2>
        <div className="list">
          {data.membres.map((m) => (
            <div key={m.user_id} className="row">
              <div><div className="name">{m.nom || m.email}{m.role === "admin" && <span className="pill">administrateur</span>}</div><div className="meta">{m.email}</div></div>
            </div>
          ))}
        </div>
        {isAdmin && (
          <>
            <h2>Accès autorisés</h2>
            <div className="hint">Ajoutez l'adresse email d'un membre de la famille. Il pourra se connecter avec un lien reçu par email et verra les deux appartements.</div>
            <div className="list">
              {autorises.map((a) => (
                <div key={a.email} className="row">
                  <div>
                    <div className="name">{a.nom || a.email}</div>
                    <div className="meta">{a.email} · {data.membres.some((m) => m.email === a.email) ? "connecté au moins une fois" : "pas encore connecté"}</div>
                  </div>
                  {a.email !== moi.email && <div className="actions"><ConfirmDelete label="Retirer l'accès" onConfirm={() => revoke(a)} /></div>}
                </div>
              ))}
            </div>
            <form className="panel" onSubmit={invite}>
              <div className="grid2">
                <label>Adresse email<input id="i-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
                <label>Prénom<input id="i-nom" value={nom} onChange={(e) => setNom(e.target.value)} /></label>
              </div>
              <button className="btn primary" type="submit">Donner l'accès</button>
            </form>
          </>
        )}
      </section>
    </>
  );
}
