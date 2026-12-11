"use client";

// Coach: Khethiwe's glute-priority recomp program (see TRAINER.md).
// Logs sessions against the plan, daily weigh-ins and Sunday check-ins.
// Data lives in the app's local-first store, so it syncs across devices
// through the existing Supabase cloud sync once signed in (Settings).

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button, Card, EmptyState, Field, Input, PageTitle, SectionTitle, Select, Stat, Tabs, Textarea } from "@/components/ui";
import { currentUserEmail } from "@/lib/supabase";
import { LineChart } from "@/components/viz";
import { useStore } from "@/lib/storage";
import { formatShort, fromISO, todayISO, weekStart } from "@/lib/dates";

type Ex = { name: string; sets: number; lo: number; hi: number; inc: number; timed?: boolean };
type SetLog = { kg: number; reps: number };
type Session = { id: string; date: string; day: string; title: string; exercises: { name: string; sets: SetLog[] }[]; notes: string; savedAt: string };
type WeighIn = { date: string; kg: number };
type CheckIn = { date: string; waist: number | null; hips: number | null; energy: number | null; sleep: number | null; hunger: number | null; photos: boolean; notes: string };

const e = (name: string, sets: number, lo: number, hi: number, inc: number, timed = false): Ex => ({ name, sets, lo, hi, inc, timed });
const PLAN: Record<string, { title: string; ex: Ex[] }> = {
  lowerA: { title: "Lower A: glutes", ex: [e("Barbell hip thrust", 4, 6, 10, 2.5), e("Romanian deadlift", 3, 8, 10, 2.5), e("Bulgarian split squat (each leg)", 3, 8, 12, 1), e("Cable kickback (each leg)", 3, 12, 15, 1), e("Hip abduction machine", 3, 15, 20, 2.5), e("Dead bug (each side)", 3, 8, 8, 0)] },
  upperA: { title: "Upper A", ex: [e("Lat pulldown", 3, 8, 12, 2.5), e("Seated DB shoulder press", 3, 8, 12, 1), e("Seated cable row", 3, 10, 12, 2.5), e("Incline DB press", 3, 8, 12, 1), e("Lateral raise", 3, 12, 15, 1), e("Plank", 3, 30, 45, 0, true)] },
  lowerB: { title: "Lower B: quads and legs", ex: [e("Back squat", 4, 6, 10, 2.5), e("Leg press (feet high)", 3, 10, 12, 5), e("Walking lunge (each leg)", 3, 10, 10, 1), e("Leg extension", 3, 12, 15, 2.5), e("Leg curl", 3, 10, 12, 2.5), e("Standing calf raise", 3, 12, 15, 2.5)] },
  upperB: { title: "Upper B", ex: [e("Assisted pull-up or neutral pulldown", 3, 6, 10, 2.5), e("DB bench press", 3, 8, 12, 1), e("One-arm DB row (each arm)", 3, 10, 12, 1), e("Face pull", 3, 12, 15, 2.5), e("Biceps curl", 2, 10, 12, 1), e("Triceps pushdown", 2, 10, 12, 2.5), e("Cable crunch", 3, 10, 12, 2.5)] },
  lowerC: { title: "Lower C: glutes and hamstrings", ex: [e("Hip thrust (moderate)", 3, 10, 12, 2.5), e("B-stance RDL (each leg)", 3, 8, 10, 1), e("Step-up (each leg)", 3, 10, 10, 1), e("45-degree back extension", 3, 12, 15, 2.5), e("Cable pull-through", 3, 12, 15, 2.5), e("Hip abduction machine", 2, 20, 20, 2.5), e("Side plank (each side)", 3, 30, 30, 0, true)] },
};
const DAYMAP: Record<number, string> = { 1: "lowerA", 2: "upperA", 4: "lowerB", 5: "upperB", 6: "lowerC" };
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const range = (x: Ex) => `${x.sets} x ${x.lo === x.hi ? x.lo : `${x.lo}-${x.hi}`}${x.timed ? " s" : ""}`;
const dayLabel = (iso: string) => `${DOW[fromISO(iso).getDay()]} ${formatShort(iso)}`;

function lastFor(log: Session[], name: string, before: string) {
  for (const s of log) {
    if (s.date >= before) continue;
    const ex = s.exercises.find((x) => x.name === name);
    if (ex && ex.sets.length) return { date: s.date, sets: ex.sets };
  }
  return null;
}
function hint(x: Ex, last: { sets: SetLog[] } | null) {
  if (!last) return null;
  const s = last.sets;
  if (s.length >= x.sets && s.every((r) => r.reps >= x.hi))
    return { go: true, text: x.inc ? `Ready to add weight: +${x.inc} kg` : `Ready for a harder version or more ${x.timed ? "time" : "reps"}` };
  if (s.some((r) => r.reps < x.lo)) return { go: false, text: `Keep this weight until you hit ${x.lo}+ on every set` };
  return { go: false, text: "Same weight, beat last time's reps" };
}
function topSet(sets: SetLog[]) {
  return sets.reduce((b, s) => (s.kg > b.kg || (s.kg === b.kg && s.reps > b.reps) ? s : b), sets[0]);
}

type Row = { kg: string; reps: string };

export default function CoachPage() {
  const [tab, setTab] = useState("train");
  const [log, setLog] = useStore<Session[]>("coach-workouts", []);
  const [weighins, setWeighins] = useStore<WeighIn[]>("coach-weighins", []);
  const [checkins, setCheckins] = useStore<CheckIn[]>("coach-checkins", []);

  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    currentUserEmail().then((e) => setSignedIn(!!e)).catch(() => setSignedIn(false));
  }, []);

  const today = todayISO();
  const [date, setDate] = useState(today);
  const [day, setDay] = useState(DAYMAP[new Date().getDay()] ?? "lowerA");
  const [rows, setRows] = useState<Row[][]>([]);
  const [notes, setNotes] = useState("");
  const [msg, setMsg] = useState("");

  const sorted = useMemo(() => [...log].sort((a, b) => (a.date < b.date ? 1 : -1)), [log]);
  const plan = PLAN[day];
  const existing = log.find((s) => s.id === `${date}_${day}`);

  // Rebuild the form when the date or session changes (state reset during render).
  const formKey = `${date}_${day}`;
  const [loadedKey, setLoadedKey] = useState("");
  if (loadedKey !== formKey) {
    const ex = log.find((s) => s.id === formKey);
    setLoadedKey(formKey);
    setRows(
      PLAN[day].ex.map((x) => {
        const saved = ex?.exercises.find((y) => y.name === x.name);
        if (saved) return saved.sets.map((s) => ({ kg: String(s.kg), reps: String(s.reps) }));
        const last = lastFor(sorted, x.name, date);
        const kg = last ? String(last.sets[0].kg) : "";
        return Array.from({ length: x.sets }, () => ({ kg, reps: "" }));
      })
    );
    setNotes(ex?.notes ?? "");
    setMsg(ex ? "Editing the session you saved for this date." : "");
  }

  const setCell = (i: number, j: number, k: keyof Row, v: string) =>
    setRows((r) => r.map((ex, a) => (a !== i ? ex : ex.map((row, b) => (b !== j ? row : { ...row, [k]: v })))));
  const addSet = (i: number) => setRows((r) => r.map((ex, a) => (a !== i ? ex : [...ex, { kg: ex[ex.length - 1]?.kg ?? "", reps: "" }])));

  const save = () => {
    const exercises = plan.ex
      .map((x, i) => ({ name: x.name, sets: (rows[i] ?? []).filter((r) => r.reps !== "").map((r) => ({ kg: r.kg === "" ? 0 : Number(r.kg), reps: Number(r.reps) })) }))
      .filter((x) => x.sets.length);
    if (!exercises.length) return setMsg("Fill in at least one set's reps first.");
    const s: Session = { id: `${date}_${day}`, date, day, title: plan.title, exercises, notes: notes.trim(), savedAt: new Date().toISOString() };
    setLog((prev) => [...prev.filter((p) => p.id !== s.id), s]);
    setMsg("Saved. Nice work.");
  };

  const monday = weekStart(today);
  const thisWeek = log.filter((s) => s.date >= monday).length;

  // Body
  const wi = useMemo(() => [...weighins].sort((a, b) => (a.date < b.date ? -1 : 1)), [weighins]);
  const avg = useMemo(
    () =>
      wi.map((p) => {
        const t = fromISO(p.date).getTime();
        const win = wi.filter((q) => { const u = fromISO(q.date).getTime(); return u <= t && u > t - 7 * 864e5; });
        return { date: p.date, kg: win.reduce((a, q) => a + q.kg, 0) / win.length };
      }),
    [wi]
  );
  const lastAvg = avg[avg.length - 1];
  const ref = lastAvg ? avg.filter((p) => fromISO(p.date).getTime() <= fromISO(lastAvg.date).getTime() - 14 * 864e5).pop() : undefined;
  const ci = useMemo(() => [...checkins].sort((a, b) => (a.date < b.date ? -1 : 1)), [checkins]);
  const waists = ci.filter((c) => c.waist != null);
  const hips = ci.filter((c) => c.hips != null);
  const delta = (a: CheckIn[], k: "waist" | "hips") => {
    if (a.length < 2) return "--";
    const d = (a[a.length - 1][k] as number) - (a[0][k] as number);
    return `${d > 0 ? "+" : ""}${d.toFixed(1)} cm`;
  };

  const [biDate, setBiDate] = useState(today);
  const [biKg, setBiKg] = useState("");
  const [biMsg, setBiMsg] = useState("");
  const saveWeigh = () => {
    const v = parseFloat(biKg);
    if (!(v > 25 && v < 200)) return setBiMsg("Enter a weight in kg.");
    setWeighins((p) => [...p.filter((x) => x.date !== biDate), { date: biDate, kg: v }]);
    setBiKg("");
    setBiMsg("Saved.");
  };

  const blank = { date: today, waist: "", hips: "", energy: "", sleep: "", hunger: "", photos: false, notes: "" };
  const [c, setC] = useState(blank);
  const [ciMsg, setCiMsg] = useState("");
  const num = (s: string) => (s === "" || isNaN(Number(s)) ? null : Number(s));
  const saveCheck = () => {
    const rec: CheckIn = { date: c.date, waist: num(c.waist), hips: num(c.hips), energy: num(c.energy), sleep: num(c.sleep), hunger: num(c.hunger), photos: c.photos, notes: c.notes.trim() };
    if (rec.waist == null && rec.hips == null && !rec.notes) return setCiMsg("Add at least waist, hips or a note.");
    setCheckins((p) => [...p.filter((x) => x.date !== rec.date), rec]);
    setCiMsg("Check-in saved.");
  };

  // Progress
  const names = useMemo(() => [...new Set(sorted.flatMap((s) => s.exercises.map((x) => x.name)))], [sorted]);
  const [pick, setPick] = useState("");
  const lift = names.includes(pick) ? pick : names[0] ?? "";
  const liftPts = [...sorted].reverse().filter((s) => s.exercises.some((x) => x.name === lift)).map((s) => {
    const t = topSet(s.exercises.find((x) => x.name === lift)!.sets);
    return { label: `${formatShort(s.date)} (x${t.reps})`, value: t.kg };
  });
  const bests = useMemo(() => {
    const b: Record<string, SetLog & { date: string }> = {};
    sorted.forEach((s) => s.exercises.forEach((x) => {
      const t = topSet(x.sets);
      const cur = b[x.name];
      if (!cur || t.kg > cur.kg || (t.kg === cur.kg && t.reps > cur.reps)) b[x.name] = { ...t, date: s.date };
    }));
    return Object.entries(b);
  }, [sorted]);

  return (
    <div>
      <PageTitle title="Coach" subtitle="Glute-priority recomp, block 1. Log every set; the plan tells you when to add weight." />
      {signedIn === false && (
        <p className="mb-6 rounded-2xl border border-line bg-beige/60 px-4 py-3 text-sm text-ink">
          Saving on this device only. <Link href="/settings" className="font-medium text-brown underline">Sign in under Settings</Link> with your email so your logs sync to your other devices.
        </p>
      )}
      <div className="mb-6 grid grid-cols-3 gap-3">
        <Stat label="This week" value={`${thisWeek} / 5`} hint="sessions" />
        <Stat label="7-day avg" value={lastAvg ? `${lastAvg.kg.toFixed(1)} kg` : "--"} />
        <Stat label="Waist" value={waists.length ? `${waists[waists.length - 1].waist} cm` : "--"} />
      </div>
      <Tabs tabs={[{ id: "train", label: "Train" }, { id: "body", label: "Body" }, { id: "progress", label: "Progress" }, { id: "plan", label: "Plan" }]} active={tab} onChange={setTab} />

      {tab === "train" && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:items-start">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date">
                <Input type="date" value={date} onChange={(ev) => { setDate(ev.target.value); const k = DAYMAP[fromISO(ev.target.value).getDay()]; if (k) setDay(k); }} />
              </Field>
              <Field label="Session">
                <Select value={day} onChange={(ev) => setDay(ev.target.value)}>
                  {Object.entries(PLAN).map(([k, p]) => <option key={k} value={k}>{p.title}</option>)}
                </Select>
              </Field>
            </div>
            {!DAYMAP[fromISO(date).getDay()] && <p className="text-sm text-soft">Rest day in your plan. Go for a walk, or pick a session if you are making one up.</p>}
            {plan.ex.map((x, i) => {
              const last = lastFor(sorted, x.name, date);
              const h = hint(x, last);
              return (
                <Card key={day + x.name}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-medium text-ink">{x.name}</h3>
                    <span className="whitespace-nowrap text-sm font-semibold text-brown">{range(x)}</span>
                  </div>
                  <p className="mt-1 text-sm text-soft">
                    {last ? `Last (${dayLabel(last.date)}): ${last.sets.map((s) => `${s.kg} kg x ${s.reps}`).join(", ")}` : "No previous log. Pick a weight that leaves 1 to 2 reps in reserve."}
                  </p>
                  {h && <span className={`mt-2 inline-block rounded-full px-3 py-0.5 text-xs font-semibold ${h.go ? "bg-sage/20 text-[#3d6b2a]" : "bg-beige text-soft"}`}>{h.text}</span>}
                  <div className="mt-3 space-y-2">
                    {(rows[i] ?? []).map((r, j) => (
                      <div key={j} className="flex items-center gap-2 text-sm">
                        <span className="w-7 font-semibold text-faint">S{j + 1}</span>
                        <Input type="number" inputMode="decimal" step="0.5" aria-label={`Set ${j + 1} kg`} className="!w-20 text-center text-base" value={r.kg} onChange={(ev) => setCell(i, j, "kg", ev.target.value)} />
                        <span className="text-faint">kg</span>
                        <Input type="number" inputMode="numeric" aria-label={`Set ${j + 1} ${x.timed ? "seconds" : "reps"}`} className="!w-20 text-center text-base" value={r.reps} onChange={(ev) => setCell(i, j, "reps", ev.target.value)} />
                        <span className="text-faint">{x.timed ? "sec" : "reps"}</span>
                      </div>
                    ))}
                  </div>
                  <Button variant="quiet" className="mt-2 !px-0" onClick={() => addSet(i)}>+ Add set</Button>
                </Card>
              );
            })}
            <Field label="Notes (how it felt, sleep, anything sore)">
              <Textarea value={notes} onChange={(ev) => setNotes(ev.target.value)} />
            </Field>
            <div className="flex items-center gap-3">
              <Button onClick={save}>{existing ? "Update session" : "Save session"}</Button>
              <span className="text-sm text-soft">{msg}</span>
            </div>
          </div>
          <Card className="lg:sticky lg:top-6">
            <SectionTitle>Recent sessions</SectionTitle>
            {sorted.length === 0 ? <p className="text-sm text-soft">Your first session will show here.</p> : (
              <ul className="divide-y divide-line">
                {sorted.slice(0, 12).map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span><span className="font-medium text-ink">{dayLabel(s.date)}</span><br /><span className="text-soft">{s.title}</span></span>
                    <Button variant="ghost" onClick={() => { setDate(s.date); setDay(s.day); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Open</Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {tab === "body" && (
        <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
          <div className="space-y-6">
            <Card>
              <SectionTitle>Body weight, 7-day average</SectionTitle>
              {avg.length ? <LineChart points={avg.map((p) => ({ label: formatShort(p.date), value: Number(p.kg.toFixed(1)) }))} unit=" kg" /> : <EmptyState title="No weigh-ins yet" hint="Weigh in each morning; the average smooths out daily swings." />}
              <div className="mt-4 grid grid-cols-2 gap-3">
                <Stat label="Change, last 2 weeks" value={lastAvg && ref ? `${((lastAvg.kg - ref.kg) / 2).toFixed(2)} kg/wk` : "--"} />
                <Stat label="Weigh-ins" value={wi.length} />
              </div>
            </Card>
            <Card>
              <SectionTitle>Waist</SectionTitle>
              {waists.length ? <LineChart points={waists.map((x) => ({ label: formatShort(x.date), value: x.waist as number }))} unit=" cm" /> : <EmptyState title="No waist measurements yet" />}
              <SectionTitle>Hips</SectionTitle>
              {hips.length ? <LineChart points={hips.map((x) => ({ label: formatShort(x.date), value: x.hips as number }))} unit=" cm" /> : <EmptyState title="No hip measurements yet" />}
              <div className="mt-4 grid grid-cols-2 gap-3">
                <Stat label="Waist since start" value={delta(waists, "waist")} />
                <Stat label="Hips since start" value={delta(hips, "hips")} />
              </div>
            </Card>
          </div>
          <div className="space-y-6">
            <Card>
              <SectionTitle>Morning weigh-in</SectionTitle>
              <p className="mb-3 text-sm text-soft">After the toilet, before food or drink.</p>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Date"><Input type="date" value={biDate} onChange={(ev) => setBiDate(ev.target.value)} /></Field>
                <Field label="kg"><Input type="number" inputMode="decimal" step="0.1" className="text-base" value={biKg} onChange={(ev) => setBiKg(ev.target.value)} /></Field>
              </div>
              <div className="mt-3 flex items-center gap-3"><Button onClick={saveWeigh}>Save</Button><span className="text-sm text-soft">{biMsg}</span></div>
            </Card>
            <Card>
              <SectionTitle>Sunday check-in</SectionTitle>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Field label="Date"><Input type="date" value={c.date} onChange={(ev) => setC({ ...c, date: ev.target.value })} /></Field>
                <Field label="Waist at navel, cm"><Input type="number" inputMode="decimal" step="0.1" className="text-base" value={c.waist} onChange={(ev) => setC({ ...c, waist: ev.target.value })} /></Field>
                <Field label="Hips at widest, cm"><Input type="number" inputMode="decimal" step="0.1" className="text-base" value={c.hips} onChange={(ev) => setC({ ...c, hips: ev.target.value })} /></Field>
                <Field label="Energy 1-5"><Input type="number" min={1} max={5} className="text-base" value={c.energy} onChange={(ev) => setC({ ...c, energy: ev.target.value })} /></Field>
                <Field label="Sleep 1-5"><Input type="number" min={1} max={5} className="text-base" value={c.sleep} onChange={(ev) => setC({ ...c, sleep: ev.target.value })} /></Field>
                <Field label="Hunger 1-5"><Input type="number" min={1} max={5} className="text-base" value={c.hunger} onChange={(ev) => setC({ ...c, hunger: ev.target.value })} /></Field>
              </div>
              <label className="mt-3 flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" className="h-5 w-5" checked={c.photos} onChange={(ev) => setC({ ...c, photos: ev.target.checked })} />
                Progress photos taken (every 2nd week)
              </label>
              <div className="mt-3"><Field label="Notes (cycle phase, stress, wins)"><Textarea value={c.notes} onChange={(ev) => setC({ ...c, notes: ev.target.value })} /></Field></div>
              <div className="mt-3 flex items-center gap-3"><Button onClick={saveCheck}>Save check-in</Button><span className="text-sm text-soft">{ciMsg}</span></div>
            </Card>
          </div>
        </div>
      )}

      {tab === "progress" && (
        <div className="space-y-6">
          <Card>
            <Field label="Exercise">
              <Select value={lift} onChange={(ev) => setPick(ev.target.value)}>
                {names.length ? names.map((n) => <option key={n}>{n}</option>) : <option>No lifts logged yet</option>}
              </Select>
            </Field>
            <div className="mt-4">
              <SectionTitle>Top set per session</SectionTitle>
              {liftPts.length ? <LineChart points={liftPts} unit=" kg" /> : <EmptyState title="Log a session to see your progress" />}
            </div>
          </Card>
          <Card>
            <SectionTitle>Best sets so far</SectionTitle>
            {bests.length === 0 ? <p className="text-sm text-soft">Log a session to see your bests.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-faint"><th className="py-2 pr-2">Exercise</th><th className="py-2 pr-2">Best</th><th className="py-2">Date</th></tr></thead>
                  <tbody>
                    {bests.map(([n, b]) => (
                      <tr key={n} className="border-t border-line"><td className="py-2 pr-2">{n}</td><td className="whitespace-nowrap py-2 pr-2">{b.kg} kg x {b.reps}</td><td className="whitespace-nowrap py-2">{formatShort(b.date)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "plan" && (
        <div className="space-y-6">
          <Card>
            <SectionTitle>Block 1: weeks 1 to 8</SectionTitle>
            <p className="mb-3 text-sm text-soft">Three lower-body days for glutes and legs, two upper-body days for shape and posture, core built in. Week 8 is lighter (deload).</p>
            <ul className="divide-y divide-line text-sm">
              {Object.entries(DAYMAP).map(([d, k]) => (
                <li key={d} className="py-2"><span className="font-medium text-ink">{DOW[Number(d)]}: {PLAN[k].title}</span><br /><span className="text-soft">{PLAN[k].ex.map((x) => `${x.name} ${range(x)}`).join("; ")}</span></li>
              ))}
              <li className="py-2"><span className="font-medium text-ink">Wed and Sun: rest</span><br /><span className="text-soft">Walk 8,000+ steps.</span></li>
            </ul>
          </Card>
          <Card>
            <SectionTitle>How to progress</SectionTitle>
            <p className="text-sm leading-relaxed text-ink">Stay at one weight and add reps. When every set reaches the top of the range with good form, add the smallest step (2.5 kg barbell or machine, 1 to 2 kg dumbbell) and start back at the bottom of the range. Rest 2 to 3 minutes on the first two lifts, 60 to 90 seconds on the rest.</p>
            <p className="mt-2 text-sm text-soft">Stop any exercise that causes pain and check with a doctor or physio before continuing it.</p>
          </Card>
          <Card>
            <SectionTitle>Food by hand portions</SectionTitle>
            <p className="text-sm leading-relaxed text-ink">Each of 3 main meals: 1 to 1.5 palms protein, 1 to 2 fists vegetables, 1 cupped hand carbs (2 at the meal nearest training), 1 thumb fat. Plus 1 to 2 protein snacks: yoghurt or amasi, eggs, biltong or milk.</p>
            <p className="mt-2 text-sm text-soft">About 100 to 110 g protein and about 1,750 to 1,800 kcal a day. Both are estimates; your weight trend will show the real numbers. Also 8,000+ steps, 7 to 9 hours of sleep and 2 to 2.5 L water.</p>
          </Card>
        </div>
      )}
    </div>
  );
}
