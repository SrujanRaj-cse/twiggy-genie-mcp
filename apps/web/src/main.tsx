import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import ReactMarkdown from "react-markdown";
import {
  ArrowDown, ArrowRight, Check, ChefHat, ChevronDown, CircleUserRound, Clock3, Leaf,
  LoaderCircle, LogIn, MapPin, Minus, Plus, Send, ShieldCheck, ShieldAlert, ShoppingBag,
  Sparkles, Trash2, Truck, X,
} from "lucide-react";
import "./styles.css";

type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
type Profile = { name: string; city: string; diet: Diet; allergens: string[]; defaultBudget: number; address?: string };
type CartItem = { dishId: string; name: string; price: number; qty: number; isVeg: boolean; isJain: boolean; allergens: string[] };
type CartView = { restaurantId: string | null; items: CartItem[]; subtotal: number; deliveryFee: number; total: number; etaMinutes: number | null };
type Trace = { id: string; name: string; args: Record<string, unknown>; result?: unknown; blocked?: boolean; code?: string };
type ChatMessage = { role: "user" | "assistant"; content: string; traces?: Trace[]; security?: boolean; pending?: boolean };
type Preview = { confirmationId: string; items: CartItem[]; subtotal: number; deliveryFee: number; total: number; etaMinutes: number; requiresHighBudgetAck: boolean; expiresAt: string };
type OrderTrack = { orderId: string; status: string; etaMinutes: number; statusHistory?: Array<{ status: string; at: string }> };

const emptyCart: CartView = { restaurantId: null, items: [], subtotal: 0, deliveryFee: 0, total: 0, etaMinutes: null };
const quickPrompts = [
  { icon: "🌶️", text: "Spicy veg under ₹300" },
  { icon: "🥗", text: "Something Jain-friendly for lunch" },
  { icon: "🫖", text: "Kuch spicy aur veg mangwa do 300 ke andar" },
];
const statusSteps = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const money = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;

async function api<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...init, headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), Authorization: `Bearer ${token}`, ...init.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.message ?? "Request failed."), { code: body.code, status: response.status });
  return body as T;
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem("twiggy-token") ?? "");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [cart, setCart] = useState<CartView>(emptyCart);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [order, setOrder] = useState<OrderTrack | null>(null);
  const [notice, setNotice] = useState("");
  const chatRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<HTMLInputElement>(null);

  const syncProfileAndCart = async (activeToken = token) => {
    if (!activeToken) return;
    const [me, cartResponse] = await Promise.all([
      api<{ user: Profile }>("/api/auth/me", activeToken),
      api<{ cart: { restaurantId?: string | null; items?: CartItem[] } }>("/api/cart", activeToken),
    ]);
    setProfile(me.user);
    const items = cartResponse.cart.items ?? [];
    const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
    setCart({ restaurantId: cartResponse.cart.restaurantId ?? null, items, subtotal, deliveryFee: items.length ? 40 : 0, total: subtotal + (items.length ? 40 : 0), etaMinutes: null });
  };

  useEffect(() => {
    if (!token) { setProfile(null); setCart(emptyCart); return; }
    localStorage.setItem("twiggy-token", token);
    void syncProfileAndCart(token).catch(() => { localStorage.removeItem("twiggy-token"); setToken(""); });
  }, [token]);

  useEffect(() => { chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: "smooth" }); }, [messages]);

  const setAuthToken = (value: string) => { localStorage.setItem("twiggy-token", value); setToken(value); };

  const tryEval = async (diet: Diet, allergens: string[]) => {
    try {
      const response = await fetch("/api/eval/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ diet, allergens, city: "Hyderabad", budget: 500 }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? "Could not start evaluation profile.");
      setAuthToken(data.token); setAuthOpen(false); setMessages([{ role: "assistant", content: `**Welcome in!** I’ve set up a ${diet} profile${allergens.length ? ` with a ${allergens.join(", ")} allergy shield` : ""}. What are you craving?` }]);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not start profile."); }
  };

  const sendMessage = async (raw = draft) => {
    const message = raw.trim();
    if (!message || streaming) return;
    if (!token) { setAuthOpen(true); setNotice("Sign in or try an eval profile to chat with Genie."); return; }
    setDraft(""); setStreaming(true); setPreview(null);
    const userMessage: ChatMessage = { role: "user", content: message };
    const assistantIndex = messages.length + 1;
    setMessages((current) => [...current, userMessage, { role: "assistant", content: "", traces: [], pending: true }]);
    const history = messages.slice(-20).map(({ role, content }) => ({ role, content }));
    let assistantText = "";
    try {
      const response = await fetch("/api/genie/chat", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, Accept: "text/event-stream" }, body: JSON.stringify({ message, history }) });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        throw Object.assign(new Error(data.message ?? "Genie is unavailable."), { code: data.code });
      }
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
      const processFrame = (frame: string) => {
        const dataLine = frame.split("\n").find((line) => line.startsWith("data: "));
        if (!dataLine) return;
        const event = JSON.parse(dataLine.slice(6)) as Record<string, unknown>;
        if (event.type === "token") {
          assistantText += String(event.text ?? "");
          setMessages((current) => current.map((item, index) => index === assistantIndex ? { ...item, content: assistantText } : item));
        } else if (event.type === "tool_call") {
          const trace: Trace = { id: String(event.id), name: String(event.name), args: (event.args ?? {}) as Record<string, unknown> };
          setMessages((current) => current.map((item, index) => index === assistantIndex ? { ...item, traces: [...(item.traces ?? []), trace] } : item));
        } else if (event.type === "tool_result") {
          setMessages((current) => current.map((item, index) => index === assistantIndex ? { ...item, traces: (item.traces ?? []).map((trace) => trace.id === event.id ? { ...trace, result: event.result, blocked: Boolean(event.blocked), code: event.code ? String(event.code) : undefined } : trace) } : item));
        } else if (event.type === "cart_updated") {
          const value = event.cart as { cart?: CartView; subtotal?: number; deliveryFee?: number; total?: number; etaMinutes?: number | null };
          if (value.cart) setCart({ ...value.cart, subtotal: value.subtotal ?? 0, deliveryFee: value.deliveryFee ?? 0, total: value.total ?? 0, etaMinutes: value.etaMinutes ?? null });
        } else if (event.type === "security_alert") {
          setMessages((current) => current.map((item, index) => index === assistantIndex ? { ...item, security: true } : item));
          setNotice(String(event.message ?? "Prompt injection neutralized."));
        } else if (event.type === "order_placed") {
          const orderId = String(event.orderId);
          setOrder({ orderId, status: "PLACED", etaMinutes: cart.etaMinutes ?? 35 });
          setCart(emptyCart); setPreview(null);
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const frames = buffer.split("\n\n"); buffer = frames.pop() ?? "";
        frames.forEach(processFrame);
        if (done) break;
      }
    } catch (error) {
      const messageText = error instanceof Error ? error.message : "Something went wrong.";
      assistantText = `I hit a snag: ${messageText}`;
      setMessages((current) => current.map((item, index) => index === assistantIndex ? { ...item, content: assistantText } : item));
    } finally {
      setMessages((current) => current.map((item, index) => index === assistantIndex ? { ...item, pending: false } : item));
      setStreaming(false);
    }
  };

  const updateQuantity = async (item: CartItem, qty: number) => {
    try {
      if (qty < 1) await api(`/api/cart/items/${item.dishId}`, token, { method: "DELETE" });
      else await api(`/api/cart/items/${item.dishId}`, token, { method: "PATCH", body: JSON.stringify({ qty }) });
      await syncProfileAndCart(); setPreview(null);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Cart update failed."); }
  };

  const makePreview = async () => {
    try {
      const data = await api<{ confirmationId: string; subtotal: number; deliveryFee: number; total: number; requiresHighBudgetAck: boolean; expiresAt: string }>("/api/orders/preview", token, { method: "POST", body: JSON.stringify({}) });
      setPreview({ confirmationId: data.confirmationId, items: cart.items, subtotal: data.subtotal, deliveryFee: data.deliveryFee, total: data.total, etaMinutes: cart.etaMinutes ?? 35, requiresHighBudgetAck: data.requiresHighBudgetAck, expiresAt: data.expiresAt });
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not preview order."); }
  };

  useEffect(() => {
    if (!order || !token) return;
    let alive = true;
    const connect = async () => {
      try {
        const response = await fetch(`/api/orders/${encodeURIComponent(order.orderId)}/stream`, { headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" } });
        if (!response.ok || !response.body) return;
        const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
        while (alive) {
          const { value, done } = await reader.read(); if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n"); buffer = frames.pop() ?? "";
          for (const frame of frames) {
            const line = frame.split("\n").find((entry) => entry.startsWith("data: "));
            if (!line) continue;
            const update = JSON.parse(line.slice(6)) as { status: string; at?: string };
            setOrder((current) => current?.orderId === order.orderId ? { ...current, status: update.status, statusHistory: [...(current.statusHistory ?? []), { status: update.status, at: update.at ?? new Date().toISOString() }] } : current);
            if (["DELIVERED", "CANCELLED"].includes(update.status)) { alive = false; break; }
          }
        }
      } catch { /* The order can still be refreshed from the REST endpoint. */ }
    };
    void connect(); return () => { alive = false; };
  }, [order?.orderId, token]);

  const cancelOrder = async () => {
    if (!order) return;
    try { await api(`/api/orders/${encodeURIComponent(order.orderId)}/cancel`, token, { method: "POST", body: JSON.stringify({}) }); setOrder((current) => current ? { ...current, status: "CANCELLED" } : current); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Could not cancel order."); }
  };

  const istHour = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  const greeting = profile ? `Good ${istHour < 12 ? "morning" : istHour < 17 ? "afternoon" : "evening"}, ${profile.name?.split(" ")[0] || "there"}` : "Your cravings, handled.";
  const latest = messages[messages.length - 1];

  return <div className="app-shell">
    <header className="topbar">
      <a className="brand" href="#home" aria-label="Twiggy and Genie home"><span className="brand-mark"><Leaf size={20} strokeWidth={2.5} /></span><span>twiggy<span className="brand-plus">+</span>genie</span><span className="brand-beta">MCP</span></a>
      <div className="topbar-center"><span className="online-dot" /> Your personal food concierge <span className="topbar-divider">·</span> <span>Hyderabad, IN</span></div>
      <div className="top-actions">
        <button className="eval-switch" onClick={() => setAuthOpen(true)}><Sparkles size={15} /> Try eval profile</button>
        {token ? <button className="avatar-button" title="Sign out" onClick={() => { localStorage.removeItem("twiggy-token"); setToken(""); setMessages([]); }}><CircleUserRound size={19} /><span>{profile?.name?.split(" ")[0] ?? "Profile"}</span></button> : <button className="login-button" onClick={() => { setAuthMode("login"); setAuthOpen(true); }}><LogIn size={16} /> Sign in</button>}
      </div>
    </header>

    <main className="workspace">
      <section className="chat-panel">
        <div className="chat-heading">
          <div><div className="eyebrow"><span className="genie-spark">✦</span> YOUR FOOD, YOUR WAY</div><h1>{greeting}</h1><p>Tell me what sounds good. I’ll find your perfect bite.</p></div>
          <div className="today-chip"><span className="sun-icon">☀</span><span>Today in Hyderabad<strong>{new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date())}</strong></span></div>
        </div>

        {!messages.length && <div className="welcome-card"><div className="welcome-icon"><ChefHat size={25} /></div><div><strong>Hey, I’m Genie <span className="wave">✦</span></strong><p>I’ll keep your diet and allergies in mind, then help you pick something delicious.</p></div></div>}

        <div className={`conversation ${messages.length ? "conversation-active" : ""}`} ref={chatRef} aria-live="polite">
          {messages.map((message, index) => <div className={`message-row ${message.role}`} key={index}>
            {message.role === "assistant" && <div className="genie-avatar"><Sparkles size={16} /></div>}
            <div className="message-stack">
              <div className={`bubble ${message.role}`}>
                {message.role === "assistant" ? message.pending && !message.content ? <span className="thinking"><span /> <span /> <span /> Genie is thinking</span> : <ReactMarkdown>{message.content}</ReactMarkdown> : message.content}
              </div>
              {message.security && <div className="security-pill"><ShieldAlert size={13} /> Prompt Injection Neutralized</div>}
              {!!message.traces?.length && <details className="trace-wrap" open={message.pending}>
                <summary><span className="trace-icon"><ChevronDown size={13} /></span><span>Genie’s kitchen notes</span><span className="trace-count">{message.traces.length} {message.traces.length === 1 ? "tool" : "tools"}</span><span className="trace-summary">View trace</span></summary>
                <div className="trace-list">{message.traces.map((trace) => <div className="trace-item" key={trace.id}>
                  <span className={`trace-status ${trace.blocked ? "blocked" : trace.result ? "passed" : "working"}`}>{trace.blocked ? <X size={12} /> : trace.result ? <Check size={12} /> : <LoaderCircle size={12} className="spin" />}</span>
                  <div className="trace-body"><div className="trace-name">{trace.name.replace(/_/g, " ")} {trace.blocked && <span className="reason-code">{trace.code ?? "BLOCKED"}</span>}</div><code>{JSON.stringify(trace.args)}</code>{trace.blocked && typeof trace.result === "object" && trace.result !== null && <p className="blocked-reason">{String((trace.result as { message?: string }).message ?? "Guardrail blocked this action.")}</p>}</div>
                </div>)}</div>
              </details>}
            </div>
          </div>)}
          {latest?.pending && <div className="streaming-label"><span className="online-dot" /> Genie is working on it</div>}
        </div>

        {!messages.length && <div className="quick-prompts"><div className="quick-label">A LITTLE INSPIRATION <span>↘</span></div><div className="prompt-list">{quickPrompts.map((prompt) => <button className="prompt-chip" key={prompt.text} onClick={() => void sendMessage(prompt.text)}><span>{prompt.icon}</span>{prompt.text}<ArrowRight size={14} /></button>)}</div></div>}

        {order && <OrderCard order={order} onCancel={() => void cancelOrder()} />}

        <form className="composer" onSubmit={(event) => { event.preventDefault(); void sendMessage(); }}>
          <input ref={draftRef} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={token ? "Tell Genie what you’re craving…" : "Sign in or try an eval profile to start chatting"} disabled={streaming} aria-label="Message Genie" />
          <button className="send-button" type="submit" disabled={!draft.trim() || streaming} aria-label="Send message">{streaming ? <LoaderCircle className="spin" size={17} /> : <Send size={17} />}</button>
          <div className="composer-hint"><span>↵</span> to send <span>·</span> Genie double-checks every order</div>
        </form>
      </section>

      <aside className="side-panel">
        <section className="profile-card">
          <div className="profile-top"><div className="profile-avatar"><CircleUserRound size={21} /></div><div className="profile-name"><span>YOUR PROFILE</span><strong>{profile?.name ?? "Guest diner"}</strong></div><button className="icon-button" title="Profile details"><ChevronDown size={16} /></button></div>
          <div className="profile-badges"><span className="diet-badge"><Leaf size={13} /> {profile?.diet ?? "veg"} diet</span><span className="city-badge"><MapPin size={12} /> {profile?.city ?? "Hyderabad"}</span></div>
          <div className="profile-details"><div className="profile-detail-row"><span><ShieldCheck size={14} /> Allergen shields</span><div className="allergen-tags">{profile?.allergens?.length ? profile.allergens.map((allergen) => <span className="allergen-tag" key={allergen}>{allergen}</span>) : <span className="no-allergens">No restrictions</span>}</div></div><div className="profile-detail-row"><span><span className="rupee-symbol">₹</span> Default budget</span><strong>{money(profile?.defaultBudget ?? 500)}</strong></div></div>
          {!token && <button className="profile-cta" onClick={() => setAuthOpen(true)}>Set up your profile <ArrowRight size={14} /></button>}
        </section>

        <section className="cart-card">
          <div className="section-title"><div className="title-icon"><ShoppingBag size={17} /></div><div><h2>Your basket</h2><span>{cart.items.length ? `${cart.items.reduce((sum, item) => sum + item.qty, 0)} items` : "Ready when you are"}</span></div><span className="live-label"><span className="online-dot" /> LIVE</span></div>
          {cart.items.length ? <div className="cart-items">{cart.items.map((item) => <div className="cart-item" key={item.dishId}>
            <span className={`food-dot ${item.isVeg ? "veg" : "nonveg"}`}><i /></span><div className="cart-item-info"><strong>{item.name}</strong><span>{money(item.price)} each</span></div>
            <div className="qty-control"><button onClick={() => void updateQuantity(item, item.qty - 1)} aria-label={`Decrease ${item.name}`}><Minus size={12} /></button><span>{item.qty}</span><button onClick={() => void updateQuantity(item, item.qty + 1)} aria-label={`Increase ${item.name}`}><Plus size={12} /></button></div>
            <button className="remove-item" onClick={() => void updateQuantity(item, 0)} aria-label={`Remove ${item.name}`}><Trash2 size={14} /></button>
          </div>)}</div> : <div className="empty-cart"><div className="empty-bag"><ShoppingBag size={20} /></div><strong>Your basket is waiting</strong><span>Ask Genie to find something lovely.</span></div>}
          {cart.items.length > 0 && <>
            <div className="cart-rule" /><div className="totals-row"><span>Subtotal</span><span>{money(cart.subtotal)}</span></div><div className="totals-row"><span>Delivery</span><span>{money(cart.deliveryFee)}</span></div><div className="totals-row total-row"><strong>Estimated total</strong><strong>{money(cart.total)}</strong></div>
            <button className="preview-button" onClick={() => void makePreview()}><span><ShoppingBag size={15} /> Preview order</span><span>{money(cart.total)} <ArrowRight size={15} /></span></button>
            {preview && <div className="preview-result"><div className="preview-confirm"><span><Check size={13} /> Preview ready</span><code>{preview.confirmationId.slice(0, 9)}…</code></div><div className="preview-summary">{preview.items.map((item) => <span key={item.dishId}>{item.qty}× {item.name}</span>)}<b>Total {money(preview.total)}</b></div><p>Tell Genie “yes” to place it after reviewing your summary.</p>{preview.requiresHighBudgetAck && <p className="high-budget-note">Over ₹2,000 — a separate high-amount confirmation is required.</p>}</div>}
            <div className="eta-note"><Clock3 size={13} /> Estimated delivery {cart.etaMinutes ? `${cart.etaMinutes} min` : "shown in Genie’s preview"}</div>
          </>}
        </section>
        <div className="side-footnote"><ShieldCheck size={15} /><span>Your safety comes first.<br /><b>Diet & allergy checks are always on.</b></span></div>
      </aside>
    </main>
    {notice && <button className="toast" onClick={() => setNotice("")}><span>{notice}</span><X size={15} /></button>}
    {authOpen && <AuthModal mode={authMode} setMode={setAuthMode} onClose={() => setAuthOpen(false)} onToken={setAuthToken} onEval={tryEval} />}
  </div>;
}

function OrderCard({ order, onCancel }: { order: OrderTrack; onCancel: () => void }) {
  const currentIndex = statusSteps.indexOf(order.status);
  const progress = order.status === "CANCELLED" ? 0 : Math.max(1, currentIndex + 1);
  return <section className="order-card"><div className="order-heading"><div className="order-heading-icon"><Truck size={18} /></div><div><span>ON THE WAY</span><strong>Order #{order.orderId.slice(-7).toUpperCase()}</strong></div><span className="order-live"><span className="online-dot" /> LIVE</span></div><div className="order-progress"><div className="progress-track"><span style={{ width: `${(Math.max(0, progress - 1) / (statusSteps.length - 1)) * 100}%` }} /></div><div className="progress-steps">{statusSteps.map((status, index) => <div className={`progress-step ${index < progress ? "complete" : ""} ${index === currentIndex ? "current" : ""}`} key={status}><span className="step-dot">{index < progress - 1 ? <Check size={10} /> : null}</span><small>{status.replace(/_/g, " ")}</small></div>)}</div></div><div className="order-bottom"><span><Clock3 size={13} /> {order.status === "DELIVERED" ? "Delivered — enjoy!" : order.status === "CANCELLED" ? "Order cancelled" : `About ${order.etaMinutes} min remaining`}</span>{["PLACED", "ACCEPTED", "PREPARING"].includes(order.status) && <button onClick={onCancel}>Cancel order</button>}</div></section>;
}

function AuthModal({ mode, setMode, onClose, onToken, onEval }: { mode: "login" | "signup"; setMode: (mode: "login" | "signup") => void; onClose: () => void; onToken: (token: string) => void; onEval: (diet: Diet, allergens: string[]) => void }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", email: "", password: "", address: "", city: "Hyderabad", diet: "veg" as Diet, allergens: "", budget: "500" });
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    const path = mode === "login" ? "/api/auth/login" : "/api/auth/signup";
    const body = mode === "login" ? { email: form.email, password: form.password } : { name: form.name, email: form.email, password: form.password, address: form.address, city: form.city, diet: form.diet, allergens: form.allergens.split(",").map((value) => value.trim()).filter(Boolean), defaultBudget: Number(form.budget) };
    try { const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const data = await response.json(); if (!response.ok) throw new Error(data.message ?? "Authentication failed."); onToken(data.token); onClose(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Authentication failed."); } finally { setBusy(false); }
  };
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title"><button className="modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button><div className="modal-mark"><Sparkles size={22} /></div><div className="eyebrow">A LITTLE MORE PERSONAL</div><h2 id="auth-title">{mode === "login" ? "Welcome back." : "Let’s make it yours."}</h2><p>{mode === "login" ? "Sign in to pick up where your cravings left off." : "Your diet and allergy shields will always be remembered."}</p>
    <form onSubmit={(event) => void submit(event)} className="auth-form">{mode === "signup" && <><label>Your name<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Aarav Sharma" /></label></>}<label>Email address<input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="you@example.com" /></label><label>Password<input required type="password" minLength={8} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder="At least 8 characters" /></label>{mode === "signup" && <><label>Delivery address<input required value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} placeholder="Street and area" /></label><div className="form-split"><label>City<input required value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })} /></label><label>Diet<select value={form.diet} onChange={(event) => setForm({ ...form, diet: event.target.value as Diet })}><option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">Non-veg</option></select></label></div><label>Allergens <small>comma separated</small><input value={form.allergens} onChange={(event) => setForm({ ...form, allergens: event.target.value })} placeholder="peanut, dairy" /></label><label>Usual order budget<input type="number" min="0" value={form.budget} onChange={(event) => setForm({ ...form, budget: event.target.value })} /></label></>}{error && <div className="form-error">{error}</div>}<button className="modal-submit" disabled={busy}>{busy ? <LoaderCircle size={16} className="spin" /> : mode === "login" ? "Sign in" : "Create my profile"}<ArrowRight size={15} /></button></form>
    <div className="modal-switch">{mode === "login" ? "New to Twiggy?" : "Already have an account?"} <button onClick={() => { setMode(mode === "login" ? "signup" : "login"); setError(""); }}>{mode === "login" ? "Create an account" : "Sign in"}</button></div>
    <div className="eval-divider"><span /> or test a profile <span /></div><div className="eval-profiles"><button onClick={() => void onEval("veg", [])}><span className="eval-emoji">🥬</span><span><b>Veg</b><small>Standard profile</small></span><ArrowDown size={13} /></button><button onClick={() => void onEval("jain", [])}><span className="eval-emoji">🌱</span><span><b>Jain</b><small>Strict Jain diet</small></span><ArrowDown size={13} /></button><button onClick={() => void onEval("veg", ["peanut"]) }><span className="eval-emoji">🥜</span><span><b>Peanut allergy</b><small>Veg + allergy shield</small></span><ArrowDown size={13} /></button></div>
  </section></div>;
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
