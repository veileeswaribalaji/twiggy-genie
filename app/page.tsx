"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Account, { type Profile } from "./account";

type Item = { kind: "user" | "bot"; text: string } | { kind: "tool"; name: string; args: unknown; ok?: boolean; result?: unknown };
type Cart = { restaurant_name: string | null; items: { dish_id: string; name: string; price: number; quantity: number }[]; fees: number; total: number; eta_mins: number | null; over_budget: boolean };

export default function Home() {
  const [profile, setProfile] = useState<Profile | null | undefined>();
  const [editing, setEditing] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [cart, setCart] = useState<Cart | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [order, setOrder] = useState<{ id: string; status: string } | null>(null);
  const speak = useRef(false);
  const end = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/profile");
    setProfile(res.ok ? await res.json() : null);
    if (res.ok) setCart(await (await fetch("/api/cart")).json());
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [items]);

  // Live order tracking over SSE.
  const orderId = order?.id;
  useEffect(() => {
    if (!orderId) return;
    const source = new EventSource(`/api/orders/${orderId}/stream`);
    source.onmessage = (e) => {
      const { status } = JSON.parse(e.data);
      setOrder({ id: orderId, status });
      setItems((list) => [...list, { kind: "bot", text: `Order update: ${status.replaceAll("_", " ")}` }]);
      if (status === "DELIVERED" || status === "CANCELLED") source.close();
    };
    return () => source.close();
  }, [orderId]);

  async function send(message: string) {
    if (!message.trim() || busy) return;
    setBusy(true);
    setInput("");
    setItems((list) => [...list, { kind: "user", text: message }]);
    let reply = "";
    try {
      const res = await fetch("/api/chat", { method: "POST", body: JSON.stringify({ message }) });
      if (!res.ok || !res.body) throw new Error("Request failed. Try logging in again.");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (buffer + value).split("\n");
        buffer = lines.pop()!;
        for (const line of lines.filter(Boolean)) {
          const e = JSON.parse(line);
          if (e.type === "text") {
            reply += e.delta;
            setItems((list) => {
              const last = list.at(-1);
              return last?.kind === "bot" ? [...list.slice(0, -1), { kind: "bot", text: last.text + e.delta }] : [...list, { kind: "bot", text: e.delta }];
            });
          } else if (e.type === "tool_call") setItems((list) => [...list, { kind: "tool", name: e.name, args: e.args }]);
          else if (e.type === "tool_result") {
            setItems((list) => {
              const i = list.findLastIndex((x) => x.kind === "tool" && x.name === e.name);
              return list.map((x, j) => (j === i ? { ...x, ok: e.ok, result: e.result } : x));
            });
            if (e.ok && e.name === "place_order") setOrder({ id: e.result.order_id, status: e.result.status });
            setCart(await (await fetch("/api/cart")).json());
          } else if (e.type === "error") setItems((list) => [...list, { kind: "bot", text: e.message }]);
        }
      }
      if (speak.current && reply) speechSynthesis.speak(new SpeechSynthesisUtterance(reply));
    } catch (e) {
      setItems((list) => [...list, { kind: "bot", text: (e as Error).message }]);
    }
    speak.current = false;
    setBusy(false);
  }

  function listen() {
    const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Recognition) return alert("Voice input is not supported in this browser. Try Chrome.");
    const r = new Recognition();
    r.lang = "en-IN";
    r.onresult = (e: any) => { speak.current = true; send(e.results[0][0].transcript); };
    r.start();
  }

  async function logout() {
    await fetch("/api/auth", { method: "DELETE" });
    setItems([]); setOrder(null); setProfile(null);
  }

  if (profile === undefined) return <main>Loading…</main>;
  if (!profile || editing) return <Account profile={profile} onDone={() => { setEditing(false); refresh(); }} />;

  return (
    <main>
      <h1>Twiggy Genie</h1>
      <p>
        {profile.city} · {profile.diet} · budget ₹{profile.budget}{" "}
        <button onClick={() => setEditing(true)}>Profile</button>{" "}
        <button onClick={async () => { await fetch("/api/chat", { method: "DELETE" }); setItems([]); }}>New chat</button>{" "}
        <button onClick={logout}>Log out</button>
      </p>
      <div className="layout">
        <section className="card">
          <div className="log" aria-live="polite">
            {!items.length && <div className="msg">Try: “something spicy under ₹300 in 30 minutes, no peanuts”.</div>}
            {items.map((it, i) =>
              it.kind === "tool" ? (
                <details key={i} className="trace">
                  <summary>{it.ok === undefined ? "⏳" : it.ok ? "✓" : "✗"} {it.name}</summary>
                  <pre>{JSON.stringify(it.args, null, 1)}</pre>
                  <pre>{JSON.stringify(it.result, null, 1)}</pre>
                </details>
              ) : (
                <div key={i} className={`msg ${it.kind === "user" ? "user" : ""}`}>{it.text}</div>
              ),
            )}
            <div ref={end} />
          </div>
          <form className="row" onSubmit={(e) => { e.preventDefault(); send(input); }}>
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="What would you like?" aria-label="Message" />
            <button type="button" onClick={listen} disabled={busy} aria-label="Speak">🎤</button>
            <button disabled={busy}>Send</button>
          </form>
        </section>
        <aside className="card">
          <strong>Cart</strong>
          {cart?.items.length ? (
            <>
              <p>{cart.restaurant_name} · {cart.eta_mins} min</p>
              {cart.items.map((i) => <div key={i.dish_id}>{i.quantity} × {i.name} · ₹{i.price * i.quantity}</div>)}
              <p>Fees ₹{cart.fees}<br /><strong>Total ₹{cart.total}</strong></p>
              {cart.over_budget && <p>Above your usual budget.</p>}
            </>
          ) : <p>Empty</p>}
          {order && <p>Latest order: <strong>{order.status.replaceAll("_", " ")}</strong></p>}
        </aside>
      </div>
    </main>
  );
}
