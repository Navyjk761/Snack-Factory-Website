import './lib/background';
import { useEffect, useState } from 'react';
import { View, Text, TextInput, ScrollView, Pressable, StyleSheet, AppState, StatusBar, Platform } from 'react-native';
import { kvGet, kvSet, enqueue, outboxAll, pending } from './lib/db';
import { login, flush, refresh } from './lib/sync';
import { registerBackground } from './lib/background';

const inr = p => '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = m => +(m / 1000).toFixed(3);
const C = { brand: '#0f5c5c', bg: '#f2f4f6', line: '#d9dfe5', muted: '#5d6b7a', bad: '#b42318', good: '#1e7b4a', warn: '#a15c00' };
const TABS = { salesman: ['New order', 'My orders', 'My sales'], production: ['Purchase', 'Production', 'Stock'] };
const ACCOUNTS = [['salesmanA', 'salesman', 'Salesman A'], ['salesmanB', 'salesman', 'Salesman B'], ['production', 'production', 'Production supervisor']];

// ---------- small building blocks
const Btn = ({ t, onPress, ghost }) => <Pressable accessibilityRole="button" onPress={onPress} style={[s.btn, ghost && s.ghost]}><Text style={[s.btnT, ghost && { color: C.brand }]}>{t}</Text></Pressable>;
const Field = ({ label, ...p }) => <View style={{ marginBottom: 10 }}><Text style={s.label}>{label}</Text><TextInput style={s.input} placeholderTextColor="#98a2b3" {...p} /></View>;
const Card = ({ children }) => <View style={s.card}>{children}</View>;
const Choice = ({ options, value, onChange }) => <View style={s.row}>{options.map(o => <Pressable key={o.id} onPress={() => onChange(o.id)} style={[s.pill, value === o.id && s.pillOn]}><Text style={{ color: value === o.id ? '#fff' : C.brand }}>{o.name}</Text></Pressable>)}</View>;
const Pill = ({ t, color }) => <Text style={[s.chip, { color, borderColor: color }]}>{t}</Text>;

export default function App() {
  const [session, setSession] = useState(() => kvGet('session'));
  const [tab, setTab] = useState(null);
  const [, setTick] = useState(0);
  const [msg, setMsg] = useState({ t: '', bad: false });
  const bump = () => setTick(x => x + 1);
  const say = (t, bad = false) => setMsg({ t, bad });

  const sync = async () => { await flush(); await refresh(); bump(); };
  useEffect(() => {
    if (!session) return;
    setTab(TABS[session.user.role][0]); registerBackground(); sync();
    const timer = setInterval(sync, 30000);                                    // also retries when the network returns
    const sub = AppState.addEventListener('change', st => st === 'active' && sync());
    return () => { clearInterval(timer); sub.remove(); };
  }, [session]);

  if (!session) return <Login onDone={d => setSession(d)} />;
  const user = session.user, owner = user.id, masters = kvGet('masters'), waiting = pending(owner).length;
  const after = async (text, bad) => { say(text, bad); bump(); if (!bad) { await flush(); bump(); } };
  const logout = () => { kvSet('session', null); setSession(null); };
  const props = { owner, masters, after, say };

  return (
    <View style={s.screen}>
      <View style={s.head}>
        <View style={{ flex: 1 }}><Text style={s.headT}>{user.name}</Text>
          <Text style={s.headS}>{waiting ? `${waiting} waiting to send` : 'All sent'} · {kvGet('syncedAt') ? 'synced ' + new Date(kvGet('syncedAt')).toLocaleTimeString() : 'not synced yet'}</Text></View>
        <Pressable onPress={sync}><Text style={s.headB}>Sync now</Text></Pressable>
        <Pressable onPress={logout}><Text style={s.headB}>Sign out</Text></Pressable>
      </View>
      {kvGet('expired') && <Text style={s.banner}>Your sign-in expired. Sign out and sign in again when online. Nothing you saved is lost.</Text>}
      {!!msg.t && <Text style={[s.banner, { color: msg.bad ? C.bad : C.good }]}>{msg.t}</Text>}
      <ScrollView contentContainerStyle={{ padding: 14 }} keyboardShouldPersistTaps="handled">
        {!masters ? <Text>Connect to the internet once to download customers, products and prices.</Text> :
          user.role === 'salesman' ? (tab === 'New order' ? <NewOrder {...props} /> : tab === 'My orders' ? <MyOrders {...props} /> : <MySales {...props} />) :
          (tab === 'Purchase' ? <Purchase {...props} /> : tab === 'Production' ? <Production {...props} /> : <Stock />)}
      </ScrollView>
      <View style={s.tabs}>{TABS[user.role].map(t => <Pressable key={t} style={s.tab} onPress={() => { setTab(t); say(''); }}><Text style={[s.tabT, tab === t && { color: C.brand, fontWeight: '700' }]}>{t}</Text></Pressable>)}</View>
    </View>
  );
}

// ---------- sign in (needs the network once)
function Login({ onDone }) {
  const [server, setServer] = useState(kvGet('server') || 'http://192.168.1.10:3000');
  const [acct, setAcct] = useState(0), [pw, setPw] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr('');
    try { const [u, r] = ACCOUNTS[acct]; onDone(await login(server, u, r, pw)); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <View style={[s.screen, { padding: 20, justifyContent: 'center' }]}>
      <Text style={{ fontSize: 22, fontWeight: '700', marginBottom: 16 }}>Snack factory field app</Text>
      <Field label="Server address" value={server} onChangeText={setServer} autoCapitalize="none" autoCorrect={false} />
      <Text style={s.label}>Sign in as</Text>
      <Choice options={ACCOUNTS.map((a, i) => ({ id: i, name: a[2] }))} value={acct} onChange={setAcct} />
      <Field label="Password" value={pw} onChangeText={setPw} secureTextEntry autoCapitalize="none" />
      {!!err && <Text style={{ color: C.bad, marginBottom: 8 }}>{err === 'No network' ? 'Cannot reach the server. Check the address and your network.' : err}</Text>}
      <Btn t={busy ? 'Signing in…' : 'Sign in'} onPress={go} />
    </View>
  );
}

// ---------- salesman
function NewOrder({ owner, masters, after }) {
  const [cust, setCust] = useState(masters.customers[0] && masters.customers[0].id), [q, setQ] = useState({});
  const fg = masters.items.filter(i => i.kind === 'fg');
  const submit = () => {
    const lines = fg.filter(p => +q[p.id] > 0).map(p => ({ item_id: p.id, qty: +q[p.id] }));
    if (!cust || !lines.length) return after('Choose a customer and enter a quantity', true);
    enqueue(owner, 'order', '/orders', { customer_id: cust, lines }); setQ({}); after('Order saved on this phone. Sending when there is a network.');
  };
  return <Card>
    <Text style={s.h}>New order</Text>
    <Text style={s.label}>Customer</Text><Choice options={masters.customers.map(c => ({ id: c.id, name: `${c.name} (${c.state})` }))} value={cust} onChange={setCust} />
    {fg.map(p => <Field key={p.id} label={`${p.name} · ${inr(p.price)} per packet`} value={q[p.id] || ''} onChangeText={v => setQ({ ...q, [p.id]: v })} keyboardType="number-pad" placeholder="Packets" />)}
    <Btn t="Submit order" onPress={submit} />
  </Card>;
}

function ordersList(owner, masters) {
  const server = kvGet('orders') || [], have = new Set(server.map(o => o.uuid));
  const nm = id => (masters.items.find(i => i.id === id) || {}).name, price = id => (masters.items.find(i => i.id === id) || {}).price || 0;
  const local = outboxAll(owner).filter(o => o.kind === 'order' && !have.has(o.body.uuid)).map(o => ({
    key: o.uuid, created: o.created, customer: masters.customers.find(c => c.id === o.body.customer_id) || { name: '?' }, error: o.error,
    lines: o.body.lines.map(l => ({ name: nm(l.item_id), qty: l.qty })), total: o.body.lines.reduce((t, l) => t + Math.round(l.qty * price(l.item_id)), 0),
    status: o.status === 'rejected' ? 'rejected by server' : o.status === 'done' ? 'sent' : 'waiting to send' }));
  return [...local, ...server.map(o => ({ key: 's' + o.id, created: o.created, customer: o.customer, total: o.total, status: o.status, lines: o.lines.map(l => ({ name: l.name, qty: qty(l.qty) })), invoice: o.invoice && o.invoice.no }))];
}
const colorOf = st => /rejected|cancelled/.test(st) ? C.bad : /waiting|submitted/.test(st) ? C.warn : C.good;
function MyOrders({ owner, masters }) {
  const list = ordersList(owner, masters);
  return <View><Text style={s.h}>My orders</Text>{!list.length && <Text>No orders yet.</Text>}{list.map(o => <Card key={o.key}>
    <View style={s.spread}><Text style={s.bold}>{o.customer.name}</Text><Pill t={o.status} color={colorOf(o.status)} /></View>
    {o.lines.map((l, i) => <Text key={i}>{l.name} × {l.qty}</Text>)}
    <Text style={{ color: C.muted }}>{inr(o.total)} before tax · {String(o.created).slice(0, 10)}{o.invoice ? ' · ' + o.invoice : ''}</Text>
    {!!o.error && <Text style={{ color: C.bad }}>{o.error}</Text>}</Card>)}</View>;
}
function MySales({ owner, masters }) {
  const by = {}; for (const o of ordersList(owner, masters)) if (!/rejected|cancelled/.test(o.status)) { const r = by[o.customer.name] || (by[o.customer.name] = { n: 0, t: 0 }); r.n++; r.t += o.total; }
  return <View><Text style={s.h}>Customer-wise sales</Text>{!Object.keys(by).length && <Text>Nothing yet.</Text>}{Object.entries(by).map(([c, r]) => <Card key={c}><View style={s.spread}><Text style={s.bold}>{c}</Text><Text>{inr(r.t)}</Text></View><Text style={{ color: C.muted }}>{r.n} order(s)</Text></Card>)}</View>;
}

// ---------- production supervisor
function Purchase({ owner, masters, after }) {
  const mats = masters.items.filter(i => i.kind !== 'fg'), [item, setItem] = useState(mats[0] && mats[0].id), [f, setF] = useState({ supplier: '', qty: '', rate: '' });
  const rows = outboxAll(owner).filter(o => o.kind === 'purchase').slice(0, 8);
  const save = () => {
    if (!item || !(+f.qty > 0) || !(+f.rate > 0)) return after('Enter a quantity and rate above zero', true);
    enqueue(owner, 'purchase', '/purchases', { supplier: f.supplier, item_id: item, qty: +f.qty, rate: +f.rate }); setF({ supplier: '', qty: '', rate: '' }); after('Purchase saved on this phone.');
  };
  return <View><Card><Text style={s.h}>Record a purchase</Text>
    <Text style={s.label}>Item</Text><Choice options={mats.map(m => ({ id: m.id, name: `${m.name} (${m.unit})` }))} value={item} onChange={setItem} />
    <Field label="Supplier" value={f.supplier} onChangeText={v => setF({ ...f, supplier: v })} />
    <Field label="Quantity" value={f.qty} onChangeText={v => setF({ ...f, qty: v })} keyboardType="decimal-pad" />
    <Field label="Rate per unit (₹)" value={f.rate} onChangeText={v => setF({ ...f, rate: v })} keyboardType="decimal-pad" />
    <Btn t="Save purchase" onPress={save} /></Card>
    {rows.map(o => <Card key={o.id}><View style={s.spread}><Text>{(masters.items.find(i => i.id === o.body.item_id) || {}).name} × {o.body.qty} @ ₹{o.body.rate}</Text><Pill t={o.status === 'pending' ? 'waiting' : o.status} color={o.status === 'rejected' ? C.bad : o.status === 'pending' ? C.warn : C.good} /></View>{!!o.error && <Text style={{ color: C.bad }}>{o.error}</Text>}</Card>)}</View>;
}

function runsList(owner, masters) {
  const server = kvGet('runs') || [], ob = outboxAll(owner), have = new Set(server.map(r => r.uuid));
  const doneKeys = new Set(ob.filter(o => o.kind === 'run_complete').map(o => o.path.split('/')[2]));
  const fg = masters.items.find(i => i.kind === 'fg');
  const local = ob.filter(o => o.kind === 'run_start' && !have.has(o.body.uuid)).map(o => ({ key: o.body.uuid, local: o.status, error: o.error, product: fg.name, date: o.created.slice(0, 10), status: 'open', lines: [] }));
  return [...local, ...server.map(r => ({ ...r, key: r.uuid || String(r.id) }))].map(r => ({ ...r, sending: doneKeys.has(r.key) })).slice(0, 8);
}
function Production({ owner, masters, after }) {
  const fg = masters.items.find(i => i.kind === 'fg');
  const raw = masters.bom.filter(b => b.product_id === fg.id && (masters.items.find(i => i.id === b.item_id) || {}).kind === 'raw');
  const [batches, setBatches] = useState('1'), [issue, setIssue] = useState(Object.fromEntries(raw.map(b => [b.item_id, String(qty(b.qty))])));
  const start = () => {
    enqueue(owner, 'run_start', '/runs', { product_id: fg.id, batches: +batches || 1, issues: raw.map(b => ({ item_id: b.item_id, qty: +issue[b.item_id] || 0 })) });
    after('Run saved on this phone. Materials are issued when it is sent.');
  };
  return <View><Card><Text style={s.h}>Start a production run: {fg.name}</Text>
    <Field label="Batches" value={batches} onChangeText={setBatches} keyboardType="decimal-pad" />
    {raw.map(b => <Field key={b.item_id} label={`${b.name} issued (${b.unit}), standard ${qty(b.qty)}`} value={issue[b.item_id]} onChangeText={v => setIssue({ ...issue, [b.item_id]: v })} keyboardType="decimal-pad" />)}
    <Btn t="Issue materials and start run" onPress={start} /></Card>
    {runsList(owner, masters).map(r => <RunCard key={r.key} r={r} owner={owner} masters={masters} after={after} />)}</View>;
}
function RunCard({ r, owner, masters, after }) {
  const [f, setF] = useState({ good: '', damaged: '0', cartons: '', labour: String((r.labour || 0) / 100), power: String((r.power || 0) / 100), other: String((r.other || 0) / 100) });
  const set = k => v => setF({ ...f, [k]: v });
  const complete = () => {
    const pouch = masters.items.find(i => i.name.includes('pouch')), carton = masters.items.find(i => i.name.includes('Carton'));
    if (f.good === '' || f.cartons === '') return after('Enter good packets and cartons used', true);
    enqueue(owner, 'run_complete', `/runs/${r.key}/complete`, { good: +f.good, damaged: +f.damaged || 0, pack: [{ item_id: pouch.id, qty: +f.good + (+f.damaged || 0) }, { item_id: carton.id, qty: +f.cartons }] });
    after('Output saved on this phone.');
  };
  const costs = () => { enqueue(owner, 'run_costs', `/runs/${r.key}/costs`, { labour: +f.labour || 0, power: +f.power || 0, other: +f.other || 0 }); after('Costs saved on this phone.'); };
  const open = r.status === 'open' && !r.sending;
  return <Card>
    <View style={s.spread}><Text style={s.bold}>{r.id ? `Run #${r.id}` : 'New run'} · {r.date}</Text><Pill t={r.local === 'pending' ? 'not sent yet' : r.local === 'rejected' ? 'rejected' : r.sending ? 'output sending' : r.status} color={r.local === 'rejected' ? C.bad : r.status === 'done' ? C.good : C.warn} /></View>
    {!!r.error && <Text style={{ color: C.bad }}>{r.error}</Text>}
    {(r.lines || []).map((l, i) => <Text key={i} style={l.flag ? { color: C.bad, fontWeight: '600' } : null}>{l.name}: planned {qty(l.planned)}, actual {l.actual == null ? 'pending' : qty(l.actual)}{l.pct != null ? ` (${l.pct > 0 ? '+' : ''}${l.pct}%${l.flag ? ' flagged' : ''})` : ''}</Text>)}
    {r.cpp != null && <Text style={s.bold}>Cost per packet {inr(r.cpp)}</Text>}
    {r.local !== 'rejected' && <View style={{ marginTop: 8 }}>
      {open && <><Field label="Good packets" value={f.good} onChangeText={set('good')} keyboardType="number-pad" /><Field label="Damaged pouches" value={f.damaged} onChangeText={set('damaged')} keyboardType="number-pad" /><Field label="Cartons used" value={f.cartons} onChangeText={set('cartons')} keyboardType="number-pad" /><Btn t="Record output" onPress={complete} /></>}
      <Field label="Labour (₹)" value={f.labour} onChangeText={set('labour')} keyboardType="decimal-pad" /><Field label="Gas / power (₹)" value={f.power} onChangeText={set('power')} keyboardType="decimal-pad" /><Btn ghost t="Save costs" onPress={costs} /></View>}
  </Card>;
}
function Stock() {
  const st = kvGet('stock') || [];
  return <View><Text style={s.h}>Stock (as of last sync)</Text>{st.map(i => <Card key={i.id}><View style={s.spread}><Text>{i.name}</Text><Text style={s.bold}>{qty(i.qty)} {i.unit}</Text></View></Card>)}</View>;
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg, paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 48 },
  head: { backgroundColor: C.brand, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 14 }, headT: { color: '#fff', fontWeight: '700', fontSize: 16 }, headS: { color: '#cfe4e4', fontSize: 12 }, headB: { color: '#fff', textDecorationLine: 'underline' },
  banner: { padding: 10, backgroundColor: '#fff', borderBottomWidth: 1, borderColor: C.line, color: C.warn },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 8, padding: 12, marginBottom: 10 },
  h: { fontSize: 17, fontWeight: '700', marginBottom: 8 }, bold: { fontWeight: '600' }, label: { fontSize: 13, color: C.muted, marginBottom: 3 },
  input: { borderWidth: 1, borderColor: C.line, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: '#fff', fontSize: 16 },
  btn: { backgroundColor: C.brand, borderRadius: 6, padding: 12, alignItems: 'center', marginBottom: 6 }, ghost: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.brand }, btnT: { color: '#fff', fontWeight: '600', fontSize: 16 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 }, spread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  pill: { borderWidth: 1, borderColor: C.brand, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 }, pillOn: { backgroundColor: C.brand },
  chip: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, fontSize: 12 },
  tabs: { flexDirection: 'row', borderTopWidth: 1, borderColor: C.line, backgroundColor: '#fff' }, tab: { flex: 1, padding: 14, alignItems: 'center' }, tabT: { color: C.muted }
});
